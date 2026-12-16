"""End-to-end RAG ingestion, hybrid vector + BM25 reranking, and external KB querying."""

from __future__ import annotations

import logging
from typing import Any

import httpx
from rank_bm25 import BM25Okapi
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.auth import SystemConfig
from app.models.knowledge import FileRecord, KnowledgeBase
from app.retrieval.embeddings import embed_texts
from app.retrieval.loaders.parser import split_text_chunks
from app.retrieval.vectors.factory import get_vector_backend

log = logging.getLogger(__name__)


async def _get_rag_settings(db: AsyncSession) -> dict[str, Any]:
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "rag_settings"))
    ).scalar_one_or_none()
    return dict(row.value) if row and isinstance(row.value, dict) else {}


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
    pieces = split_text_chunks(text_body, chunk_size=kb.chunk_size, chunk_overlap=kb.chunk_overlap)
    if not pieces:
        return 0

    vectors = await embed_texts(
        pieces,
        dim=384,
        api_base=rag_cfg.get("embedding_api_base"),
        api_key=rag_cfg.get("embedding_api_key"),
        model=kb.embedding_model,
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


async def search_knowledge_bases(
    db: AsyncSession,
    knowledge_ids: list[str],
    query: str,
    top_k: int = 5,
) -> list[dict[str, Any]]:
    """Hybrid search across internal KBs (pgvector/Chroma/Milvus/Qdrant) and external HTTP KBs."""
    if not knowledge_ids or not query.strip():
        return []

    rag_cfg = await _get_rag_settings(db)
    kbs = (
        await db.execute(select(KnowledgeBase).where(KnowledgeBase.id.in_(knowledge_ids)))
    ).scalars().all()
    if not kbs:
        return []

    query_vec = (
        await embed_texts(
            [query],
            dim=384,
            api_base=rag_cfg.get("embedding_api_base"),
            api_key=rag_cfg.get("embedding_api_key"),
            model=kbs[0].embedding_model,
        )
    )[0]

    candidates: list[dict[str, Any]] = []
    kb_map = {k.id: k for k in kbs}

    # Group internal KBs by vector_db type
    by_backend: dict[str, list[str]] = {}
    for kb in kbs:
        if kb.is_external and kb.external_config.get("endpoint"):
            try:
                headers = {"Content-Type": "application/json"}
                if kb.external_config.get("api_key"):
                    headers["Authorization"] = f"Bearer {kb.external_config['api_key']}"
                async with httpx.AsyncClient(timeout=15.0) as client:
                    resp = await client.post(
                        kb.external_config["endpoint"],
                        headers=headers,
                        json={"query": query, "top_k": top_k},
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    for item in data.get("results") or data.get("documents") or []:
                        candidates.append(
                            {
                                "knowledge_id": kb.id,
                                "knowledge_name": kb.name,
                                "filename": item.get("title") or item.get("filename") or kb.name,
                                "content": item.get("content") or item.get("text") or "",
                                "score": float(item.get("score", 0.5)),
                            }
                        )
            except Exception as exc:
                log.warning("External KB %s failed: %s", kb.name, exc)
        else:
            by_backend.setdefault(kb.vector_db, []).append(kb.id)

    for backend_name, ids in by_backend.items():
        backend = get_vector_backend(backend_name, rag_cfg)
        hits = await backend.query(db, ids, query_vec, query, top_k=top_k)
        for h in hits:
            kb = kb_map.get(h["knowledge_id"])
            h["knowledge_name"] = kb.name if kb else ""
            h["filename"] = (h.get("metadata") or {}).get("filename", "")
            candidates.append(h)

    if not candidates:
        return []

    # Hybrid BM25 + Vector score fusion (lightweight rerank)
    corpus_tokens = [c["content"].lower().split() or [c["content"].lower()] for c in candidates]
    bm25 = BM25Okapi(corpus_tokens)
    bm25_scores = bm25.get_scores(query.lower().split() or [query.lower()])
    max_bm25 = max(bm25_scores) if len(bm25_scores) and max(bm25_scores) > 0 else 1.0

    for c, b_score in zip(candidates, bm25_scores):
        vec_score = float(c.get("score", 0.0))
        c["score"] = 0.7 * vec_score + 0.3 * (float(b_score) / max_bm25)

    candidates.sort(key=lambda x: x["score"], reverse=True)
    return candidates[:top_k]
