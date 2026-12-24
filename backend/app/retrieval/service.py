"""End-to-end RAG ingestion, Chinese/English BM25 hybrid search, external Reranker,
relevance threshold filtering, full-context mode, and external KB querying.
"""

from __future__ import annotations

import logging
import re
from itertools import zip_longest
from typing import Any

import httpx
from rank_bm25 import BM25Okapi
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.auth import SystemConfig
from app.models.knowledge import FileRecord, KnowledgeBase, KnowledgeFile
from app.retrieval.embeddings import embed_texts
from app.retrieval.external import retrieve_external_knowledge
from app.retrieval.loaders.parser import split_text_chunks
from app.retrieval.vectors.factory import get_vector_backend

log = logging.getLogger(__name__)

_TOKEN_RE = re.compile(r"[\u4e00-\u9fff]|[a-zA-Z0-9_]+")


def _tokenize_for_bm25(text: str) -> list[str]:
    """Tokenize mixed Chinese + English text accurately for BM25."""
    tokens = _TOKEN_RE.findall((text or "").lower())
    return tokens or [(text or "").lower()]


async def _get_rag_settings(db: AsyncSession) -> dict[str, Any]:
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "rag_settings"))
    ).scalar_one_or_none()
    return dict(row.value) if row and isinstance(row.value, dict) else {}


def _resolve_embedding_model(kb: KnowledgeBase | None, rag_cfg: dict[str, Any]) -> str:
    global_model = str(rag_cfg.get("embedding_model") or "").strip()
    kb_model = str(kb.embedding_model or "").strip() if kb else ""
    if kb_model and kb_model not in ("local-384", "external"):
        return kb_model
    if global_model:
        return global_model
    return "local-384"


async def ingest_file_into_kb(
    db: AsyncSession,
    kb: KnowledgeBase,
    file_rec: FileRecord,
) -> int:
    """Chunk, embed, and upsert an uploaded file into the KB's configured vector backend."""
    text_body = (file_rec.extracted_text or "").strip()
    if not text_body:
        return 0

    rag_cfg = await _get_rag_settings(db)
    chunk_size = kb.chunk_size or int(rag_cfg.get("chunk_size") or 800)
    chunk_overlap = kb.chunk_overlap if kb.chunk_overlap is not None else int(rag_cfg.get("chunk_overlap") or 120)
    splitter = str(rag_cfg.get("text_splitter") or "recursive").lower()
    md_header = bool(rag_cfg.get("markdown_header_splitter", False))

    pieces = split_text_chunks(
        text_body,
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        splitter=splitter,
        markdown_header_splitter=md_header,
    )
    if not pieces:
        return 0

    # pgvector table column is Vector(384); Chroma/Milvus/Qdrant can store native dimensions
    target_dim = 384 if kb.vector_db == "pgvector" else None
    engine = "local" if rag_cfg.get("bypass_embedding") else str(rag_cfg.get("embedding_engine") or "openai")
    model = "local-384" if rag_cfg.get("bypass_embedding") else _resolve_embedding_model(kb, rag_cfg)
    content_prefix = str(rag_cfg.get("embedding_content_prefix") or "")

    vectors = await embed_texts(
        pieces,
        dim=target_dim,
        engine=engine,
        api_base=rag_cfg.get("embedding_api_base"),
        api_key=rag_cfg.get("embedding_api_key"),
        model=model,
        batch_size=int(rag_cfg.get("embedding_batch_size") or 16),
        concurrent_requests=int(rag_cfg.get("embedding_concurrent_requests") or 4),
        prefix=content_prefix,
    )
    chunks = [
        {
            "content": piece,
            "embedding": vec,
            "metadata": {"filename": file_rec.filename, "file_id": file_rec.id},
        }
        for piece, vec in zip(pieces, vectors)
    ]
    backend = get_vector_backend(kb.vector_db, rag_cfg)
    return await backend.upsert_chunks(db, kb.id, file_rec.id, chunks)


async def _apply_external_reranker(
    candidates: list[dict[str, Any]],
    query: str,
    rag_cfg: dict[str, Any],
    top_k: int,
) -> list[dict[str, Any]]:
    """Call external Cohere/Jina/BGE/Xinference compatible /rerank API."""
    api_base = str(rag_cfg.get("reranking_api_base") or "").strip()
    if not api_base or not candidates:
        return candidates

    url = api_base if api_base.rstrip("/").endswith("/rerank") else api_base.rstrip("/") + "/rerank"
    headers = {"Content-Type": "application/json"}
    api_key = str(rag_cfg.get("reranking_api_key") or "").strip()
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    payload = {
        "model": str(rag_cfg.get("reranking_model") or "bge-reranker-v2-m3"),
        "query": query,
        "documents": [c["content"] for c in candidates],
        "top_n": min(len(candidates), max(top_k, 10)),
    }
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()
        results = data.get("results") or data.get("data") or []
        reranked: list[dict[str, Any]] = []
        for item in results:
            idx = item.get("index")
            if isinstance(idx, int) and 0 <= idx < len(candidates):
                entry = dict(candidates[idx])
                score = item.get("relevance_score")
                if score is None:
                    score = item.get("score", entry.get("score", 0.0))
                entry["score"] = float(score)
                reranked.append(entry)
        if reranked:
            reranked.sort(key=lambda x: x["score"], reverse=True)
            return reranked
    except Exception as exc:
        log.warning("External reranker (%s) failed, keeping prior ranking: %s", url, exc)
    return candidates


async def _load_full_context_hits(
    db: AsyncSession,
    kbs: list[KnowledgeBase],
    max_total_chars: int = 60000,
) -> list[dict[str, Any]]:
    """Full-context mode: inject full extracted document text from internal KBs only."""
    kb_ids = [k.id for k in kbs if not k.is_external and (k.meta or {}).get("source") != "external"]
    if not kb_ids:
        return []
    kb_map = {k.id: k for k in kbs}
    rows = (
        await db.execute(
            select(KnowledgeFile.knowledge_id, FileRecord.id, FileRecord.filename, FileRecord.extracted_text)
            .join(FileRecord, FileRecord.id == KnowledgeFile.file_id)
            .where(KnowledgeFile.knowledge_id.in_(kb_ids))
            .order_by(KnowledgeFile.created_at.asc())
        )
    ).all()

    hits: list[dict[str, Any]] = []
    used = 0
    for kb_id, file_id, filename, text in rows:
        body = (text or "").strip()
        if not body:
            continue
        remaining = max_total_chars - used
        if remaining <= 0:
            break
        snippet = body[:remaining]
        used += len(snippet)
        kb = kb_map.get(kb_id)
        hits.append(
            {
                "knowledge_id": kb_id,
                "knowledge_name": kb.name if kb else "",
                "file_id": file_id,
                "filename": filename,
                "content": snippet,
                "score": 1.0,
                "external": False,
            }
        )
    return hits


def _interleave_by_rank(groups: list[list[dict[str, Any]]], limit: int) -> list[dict[str, Any]]:
    """Merge multi-source hit lists by rank so incompatible distance/similarity scales stay balanced."""
    merged: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in zip_longest(*groups):
        for item in row:
            if not item:
                continue
            content_key = (item.get("content") or "").strip()
            if not content_key or content_key in seen:
                continue
            seen.add(content_key)
            merged.append(item)
            if len(merged) >= limit:
                return merged
    return merged


async def search_knowledge_bases(
    db: AsyncSession,
    knowledge_ids: list[str],
    query: str,
    top_k: int | None = None,
    user_id: str | None = None,
) -> list[dict[str, Any]]:
    """Full RAG search honoring top_k, full_context_mode, hybrid_search, reranker, threshold, and external KBs."""
    if not knowledge_ids or not query.strip():
        return []

    rag_cfg = await _get_rag_settings(db)
    effective_top_k = int(top_k if top_k is not None else (rag_cfg.get("top_k") or 5))
    effective_top_k = max(1, min(50, effective_top_k))

    kbs = (
        await db.execute(select(KnowledgeBase).where(KnowledgeBase.id.in_(knowledge_ids)))
    ).scalars().all()
    if not kbs:
        return []

    kb_map = {k.id: k for k in kbs}
    external_kbs = [k for k in kbs if k.is_external or (k.meta or {}).get("source") == "external"]
    internal_kbs = [k for k in kbs if k not in external_kbs]

    # 1. Retrieve from external KBs via native vector/HTTP providers (never bypassed by full_context_mode)
    external_hit_groups: list[list[dict[str, Any]]] = []
    for kb in external_kbs:
        try:
            res = await retrieve_external_knowledge(
                db,
                kb,
                queries=[query.strip()],
                count=effective_top_k,
                user_id=user_id,
            )
            hits = res.get("hits") or []
            if hits:
                external_hit_groups.append(hits)
        except Exception as exc:
            log.warning("External KB %s (%s) retrieval failed: %s", kb.name, kb.id, exc)

    # 2. Retrieve from internal KBs (full-context mode OR vector + hybrid search)
    internal_candidates: list[dict[str, Any]] = []
    if internal_kbs:
        if bool(rag_cfg.get("full_context_mode", False)):
            internal_candidates = await _load_full_context_hits(db, internal_kbs)
        else:
            by_backend: dict[str, list[KnowledgeBase]] = {}
            for kb in internal_kbs:
                by_backend.setdefault(kb.vector_db, []).append(kb)

            engine = "local" if rag_cfg.get("bypass_embedding") else str(rag_cfg.get("embedding_engine") or "openai")
            query_prefix = str(rag_cfg.get("embedding_query_prefix") or "")
            for backend_name, group_kbs in by_backend.items():
                target_dim = 384 if backend_name == "pgvector" else None
                model = "local-384" if rag_cfg.get("bypass_embedding") else _resolve_embedding_model(group_kbs[0], rag_cfg)
                query_vec = (
                    await embed_texts(
                        [query],
                        dim=target_dim,
                        engine=engine,
                        api_base=rag_cfg.get("embedding_api_base"),
                        api_key=rag_cfg.get("embedding_api_key"),
                        model=model,
                        prefix=query_prefix,
                    )
                )[0]
                backend = get_vector_backend(backend_name, rag_cfg)
                fetch_k = effective_top_k * 2 if (rag_cfg.get("hybrid_search") or rag_cfg.get("reranking_engine")) else effective_top_k
                hits = await backend.query(db, [k.id for k in group_kbs], query_vec, query, top_k=fetch_k)
                for h in hits:
                    kb = kb_map.get(h["knowledge_id"])
                    h["knowledge_name"] = kb.name if kb else ""
                    h["filename"] = (h.get("metadata") or {}).get("filename", "")
                    h["external"] = False
                    internal_candidates.append(h)

            if internal_candidates and bool(rag_cfg.get("hybrid_search", False)):
                corpus_tokens = [_tokenize_for_bm25(c["content"]) for c in internal_candidates]
                bm25 = BM25Okapi(corpus_tokens)
                bm25_scores = bm25.get_scores(_tokenize_for_bm25(query))
                max_bm25 = max(bm25_scores) if len(bm25_scores) and max(bm25_scores) > 0 else 1.0
                for c, b_score in zip(internal_candidates, bm25_scores):
                    vec_score = float(c.get("score", 0.0))
                    c["score"] = 0.7 * vec_score + 0.3 * (float(b_score) / max_bm25)

            internal_candidates.sort(key=lambda x: float(x.get("score", 0.0)), reverse=True)

            threshold = float(rag_cfg.get("relevance_threshold") or 0.0)
            if threshold > 0.0 and str(rag_cfg.get("reranking_engine") or "").strip().lower() != "external":
                internal_candidates = [c for c in internal_candidates if float(c.get("score", 0.0)) >= threshold]

    # 3. Combine internal and external candidates cleanly
    if not internal_candidates and not external_hit_groups:
        return []

    use_reranker = str(rag_cfg.get("reranking_engine") or "").strip().lower() == "external"
    if use_reranker:
        combined: list[dict[str, Any]] = list(internal_candidates)
        for grp in external_hit_groups:
            combined.extend(grp)
        combined = await _apply_external_reranker(combined, query, rag_cfg, effective_top_k)
        threshold = float(rag_cfg.get("relevance_threshold") or 0.0)
        if threshold > 0.0:
            combined = [c for c in combined if float(c.get("score", 0.0)) >= threshold]
        return combined[:effective_top_k]

    # Full context internal hits should stay intact alongside external hits
    if bool(rag_cfg.get("full_context_mode", False)) and internal_candidates:
        ext_merged = _interleave_by_rank(external_hit_groups, effective_top_k) if external_hit_groups else []
        return internal_candidates + ext_merged

    groups: list[list[dict[str, Any]]] = []
    if internal_candidates:
        groups.append(internal_candidates)
    groups.extend(external_hit_groups)
    return _interleave_by_rank(groups, effective_top_k)
