"""Four-backend enterprise vector store factory: pgvector, Chroma, Milvus, and Qdrant."""

from __future__ import annotations

import logging
import math
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any

from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import BACKEND_ROOT
from app.models.base import epoch_now
from app.models.knowledge import DocumentChunk

log = logging.getLogger(__name__)

SUPPORTED_VECTOR_DBS = ("pgvector", "chroma", "milvus", "qdrant")


def _cosine_sim(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a)) or 1.0
    nb = math.sqrt(sum(y * y for y in b)) or 1.0
    return dot / (na * nb)


class VectorBackend(ABC):
    """Common contract for pgvector, Chroma, Milvus, and Qdrant."""

    name: str

    @abstractmethod
    async def upsert_chunks(
        self,
        db: AsyncSession,
        knowledge_id: str,
        file_id: str,
        chunks: list[dict[str, Any]],
    ) -> int:
        ...

    @abstractmethod
    async def delete_file_chunks(self, db: AsyncSession, knowledge_id: str, file_id: str) -> None:
        ...

    @abstractmethod
    async def query(
        self,
        db: AsyncSession,
        knowledge_ids: list[str],
        query_vector: list[float],
        query_text: str,
        top_k: int = 5,
    ) -> list[dict[str, Any]]:
        ...


class PgVectorBackend(VectorBackend):
    """Native PostgreSQL + pgvector HNSW cosine search with full-text hybrid fallback."""

    name = "pgvector"

    async def upsert_chunks(
        self,
        db: AsyncSession,
        knowledge_id: str,
        file_id: str,
        chunks: list[dict[str, Any]],
    ) -> int:
        await self.delete_file_chunks(db, knowledge_id, file_id)
        now = epoch_now()
        for idx, item in enumerate(chunks):
            db.add(
                DocumentChunk(
                    knowledge_id=knowledge_id,
                    file_id=file_id,
                    chunk_index=idx,
                    content=item["content"],
                    vmetadata=item.get("metadata") or {},
                    embedding=item["embedding"],
                    created_at=now,
                )
            )
        await db.flush()
        return len(chunks)

    async def delete_file_chunks(self, db: AsyncSession, knowledge_id: str, file_id: str) -> None:
        await db.execute(
            delete(DocumentChunk).where(
                DocumentChunk.knowledge_id == knowledge_id,
                DocumentChunk.file_id == file_id,
            )
        )

    async def query(
        self,
        db: AsyncSession,
        knowledge_ids: list[str],
        query_vector: list[float],
        query_text: str,
        top_k: int = 5,
    ) -> list[dict[str, Any]]:
        if not knowledge_ids:
            return []

        dialect = db.bind.dialect.name if db.bind is not None else "postgresql"
        if dialect == "postgresql":
            vec_literal = "[" + ",".join(f"{v:.6f}" for v in query_vector) + "]"
            sql = text(
                """
                SELECT id, knowledge_id, file_id, chunk_index, content, vmetadata,
                       1 - (embedding <=> CAST(:vec AS vector)) AS score
                FROM document_chunks
                WHERE knowledge_id = ANY(:kb_ids) AND embedding IS NOT NULL
                ORDER BY embedding <=> CAST(:vec AS vector)
                LIMIT :limit
                """
            )
            res = await db.execute(
                sql,
                {"vec": vec_literal, "kb_ids": knowledge_ids, "limit": top_k * 2},
            )
            return [
                {
                    "id": r.id,
                    "knowledge_id": r.knowledge_id,
                    "file_id": r.file_id,
                    "chunk_index": r.chunk_index,
                    "content": r.content,
                    "metadata": r.vmetadata or {},
                    "score": float(r.score or 0.0),
                }
                for r in res.fetchall()
            ]

        # SQLite unit-test fallback using in-Python cosine similarity
        rows = (
            await db.execute(
                select(DocumentChunk).where(DocumentChunk.knowledge_id.in_(knowledge_ids))
            )
        ).scalars().all()
        scored = []
        for row in rows:
            emb = row.embedding if isinstance(row.embedding, list) else []
            sim = _cosine_sim(query_vector, emb) if emb else 0.0
            scored.append(
                {
                    "id": row.id,
                    "knowledge_id": row.knowledge_id,
                    "file_id": row.file_id,
                    "chunk_index": row.chunk_index,
                    "content": row.content,
                    "metadata": row.vmetadata or {},
                    "score": sim,
                }
            )
        scored.sort(key=lambda x: x["score"], reverse=True)
        return scored[: top_k * 2]


class ChromaVectorBackend(VectorBackend):
    """Persistent local ChromaDB vector store adapter."""

    name = "chroma"

    def __init__(self, persist_dir: str | None = None):
        self.persist_dir = persist_dir or str((BACKEND_ROOT.parent / "data" / "chroma").resolve())
        Path(self.persist_dir).mkdir(parents=True, exist_ok=True)

    def _get_collection(self, knowledge_id: str):
        import chromadb

        client = chromadb.PersistentClient(path=self.persist_dir)
        return client.get_or_create_collection(name=f"kb_{knowledge_id.replace('-', '_')}")

    async def upsert_chunks(
        self,
        db: AsyncSession,
        knowledge_id: str,
        file_id: str,
        chunks: list[dict[str, Any]],
    ) -> int:
        col = self._get_collection(knowledge_id)
        try:
            col.delete(where={"file_id": file_id})
        except Exception:
            pass
        if not chunks:
            return 0
        col.upsert(
            ids=[f"{file_id}_{i}" for i in range(len(chunks))],
            documents=[c["content"] for c in chunks],
            embeddings=[c["embedding"] for c in chunks],
            metadatas=[{"file_id": file_id, "knowledge_id": knowledge_id, **(c.get("metadata") or {})} for c in chunks],
        )
        return len(chunks)

    async def delete_file_chunks(self, db: AsyncSession, knowledge_id: str, file_id: str) -> None:
        try:
            col = self._get_collection(knowledge_id)
            col.delete(where={"file_id": file_id})
        except Exception:
            pass

    async def query(
        self,
        db: AsyncSession,
        knowledge_ids: list[str],
        query_vector: list[float],
        query_text: str,
        top_k: int = 5,
    ) -> list[dict[str, Any]]:
        hits: list[dict[str, Any]] = []
        for kb_id in knowledge_ids:
            try:
                col = self._get_collection(kb_id)
                res = col.query(query_embeddings=[query_vector], n_results=top_k)
                docs = (res.get("documents") or [[]])[0]
                metas = (res.get("metadatas") or [[]])[0]
                dists = (res.get("distances") or [[]])[0]
                for doc, meta, dist in zip(docs, metas, dists):
                    hits.append(
                        {
                            "knowledge_id": kb_id,
                            "file_id": (meta or {}).get("file_id"),
                            "content": doc,
                            "metadata": meta or {},
                            "score": max(0.0, 1.0 - float(dist)),
                        }
                    )
            except Exception as exc:
                log.warning("Chroma query skipped for %s: %s", kb_id, exc)
        hits.sort(key=lambda x: x["score"], reverse=True)
        return hits[:top_k]


class MilvusVectorBackend(VectorBackend):
    """Milvus vector store adapter (requires pymilvus and configured MILVUS_URI)."""

    name = "milvus"

    def __init__(self, uri: str = "http://127.0.0.1:19530", token: str = ""):
        self.uri = uri
        self.token = token

    def _client(self):
        from pymilvus import MilvusClient

        return MilvusClient(uri=self.uri, token=self.token or None)

    async def upsert_chunks(self, db: AsyncSession, knowledge_id: str, file_id: str, chunks: list[dict[str, Any]]) -> int:
        client = self._client()
        col_name = f"kb_{knowledge_id.replace('-', '_')}"[:60]
        if not client.has_collection(col_name):
            client.create_collection(collection_name=col_name, dimension=len(chunks[0]["embedding"]) if chunks else 384)
        data = [
            {
                "id": abs(hash(f"{file_id}_{i}")) % (2**62),
                "vector": c["embedding"],
                "content": c["content"],
                "file_id": file_id,
                "filename": (c.get("metadata") or {}).get("filename", ""),
            }
            for i, c in enumerate(chunks)
        ]
        if data:
            client.upsert(collection_name=col_name, data=data)
        return len(data)

    async def delete_file_chunks(self, db: AsyncSession, knowledge_id: str, file_id: str) -> None:
        try:
            client = self._client()
            col_name = f"kb_{knowledge_id.replace('-', '_')}"[:60]
            if client.has_collection(col_name):
                client.delete(collection_name=col_name, filter=f'file_id == "{file_id}"')
        except Exception:
            pass

    async def query(self, db: AsyncSession, knowledge_ids: list[str], query_vector: list[float], query_text: str, top_k: int = 5) -> list[dict[str, Any]]:
        client = self._client()
        hits: list[dict[str, Any]] = []
        for kb_id in knowledge_ids:
            col_name = f"kb_{kb_id.replace('-', '_')}"[:60]
            if not client.has_collection(col_name):
                continue
            res = client.search(
                collection_name=col_name,
                data=[query_vector],
                limit=top_k,
                output_fields=["content", "file_id", "filename"],
            )
            for row in (res[0] if res else []):
                ent = row.get("entity", {})
                hits.append(
                    {
                        "knowledge_id": kb_id,
                        "file_id": ent.get("file_id"),
                        "content": ent.get("content", ""),
                        "metadata": {"filename": ent.get("filename", "")},
                        "score": float(row.get("distance", 0.0)),
                    }
                )
        hits.sort(key=lambda x: x["score"], reverse=True)
        return hits[:top_k]


class QdrantVectorBackend(VectorBackend):
    """Qdrant vector store adapter (requires qdrant-client and configured QDRANT_URL)."""

    name = "qdrant"

    def __init__(self, url: str = "http://127.0.0.1:6333", api_key: str = ""):
        self.url = url
        self.api_key = api_key

    def _client(self):
        from qdrant_client import QdrantClient

        return QdrantClient(url=self.url, api_key=self.api_key or None)

    async def upsert_chunks(self, db: AsyncSession, knowledge_id: str, file_id: str, chunks: list[dict[str, Any]]) -> int:
        from qdrant_client.models import Distance, PointStruct, VectorParams
        import uuid

        client = self._client()
        col_name = f"kb_{knowledge_id.replace('-', '_')}"
        if not client.collection_exists(col_name):
            dim = len(chunks[0]["embedding"]) if chunks else 384
            client.create_collection(
                collection_name=col_name,
                vectors_config=VectorParams(size=dim, distance=Distance.COSINE),
            )
        points = [
            PointStruct(
                id=str(uuid.uuid5(uuid.NAMESPACE_DNS, f"{file_id}_{i}")),
                vector=c["embedding"],
                payload={"content": c["content"], "file_id": file_id, **(c.get("metadata") or {})},
            )
            for i, c in enumerate(chunks)
        ]
        if points:
            client.upsert(collection_name=col_name, points=points)
        return len(points)

    async def delete_file_chunks(self, db: AsyncSession, knowledge_id: str, file_id: str) -> None:
        try:
            from qdrant_client.models import FieldCondition, Filter, MatchValue

            client = self._client()
            col_name = f"kb_{knowledge_id.replace('-', '_')}"
            if client.collection_exists(col_name):
                client.delete(
                    collection_name=col_name,
                    points_selector=Filter(
                        must=[FieldCondition(key="file_id", match=MatchValue(value=file_id))]
                    ),
                )
        except Exception:
            pass

    async def query(self, db: AsyncSession, knowledge_ids: list[str], query_vector: list[float], query_text: str, top_k: int = 5) -> list[dict[str, Any]]:
        client = self._client()
        hits: list[dict[str, Any]] = []
        for kb_id in knowledge_ids:
            col_name = f"kb_{kb_id.replace('-', '_')}"
            if not client.collection_exists(col_name):
                continue
            res = client.query_points(collection_name=col_name, query=query_vector, limit=top_k)
            for pt in res.points:
                payload = pt.payload or {}
                hits.append(
                    {
                        "knowledge_id": kb_id,
                        "file_id": payload.get("file_id"),
                        "content": payload.get("content", ""),
                        "metadata": payload,
                        "score": float(pt.score or 0.0),
                    }
                )
        hits.sort(key=lambda x: x["score"], reverse=True)
        return hits[:top_k]


def get_vector_backend(backend_name: str, config: dict[str, Any] | None = None) -> VectorBackend:
    """Factory returning one of the 4 supported enterprise vector databases."""
    cfg = config or {}
    name = (backend_name or "pgvector").lower()
    if name == "chroma":
        return ChromaVectorBackend(persist_dir=cfg.get("chroma_persist_dir"))
    if name == "milvus":
        return MilvusVectorBackend(
            uri=cfg.get("milvus_uri") or "http://127.0.0.1:19530",
            token=cfg.get("milvus_token") or "",
        )
    if name == "qdrant":
        return QdrantVectorBackend(
            url=cfg.get("qdrant_url") or "http://127.0.0.1:6333",
            api_key=cfg.get("qdrant_api_key") or "",
        )
    return PgVectorBackend()
