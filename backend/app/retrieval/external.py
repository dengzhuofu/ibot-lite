"""External knowledge base connections and retrieval providers (Qdrant, Milvus, pgvector, Custom HTTP).

Aligned with iBot's architecture:
- Admin-managed connections stored in SystemConfig (credentials never leaked to clients).
- Native vector DB retrieval (Qdrant, Milvus, pgvector) reusing ibot-lite's embedding config,
  plus Custom HTTP RAG endpoint support with configurable field mapping.
- Concurrent multi-query retrieval with rank-based (zip_longest) deduplicated merging.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from itertools import zip_longest
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.auth import SystemConfig
from app.models.base import epoch_now
from app.models.knowledge import KnowledgeBase
from app.retrieval.embeddings import embed_texts

log = logging.getLogger(__name__)

EXTERNAL_KNOWLEDGE_CONNECTIONS_KEY = "external_knowledge_connections"
EXTERNAL_KNOWLEDGE_PROVIDERS = {"qdrant", "milvus", "pgvector", "custom_http"}
IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def get_provider_schema_defaults(provider: str) -> dict[str, str]:
    p = (provider or "qdrant").strip().lower()
    if p == "milvus":
        return {
            "content_field": "data.text",
            "vector_field": "vector",
            "metadata_field": "metadata",
            "document_id_field": "id",
        }
    if p == "pgvector":
        return {
            "table_name": "document_chunk",
            "collection_field": "collection_name",
            "content_field": "text",
            "vector_field": "vector",
            "metadata_field": "vmetadata",
            "document_id_field": "id",
        }
    if p == "custom_http":
        return {
            "results_path": "",
            "content_field": "content",
            "title_field": "title",
            "source_field": "source",
            "url_field": "url",
            "metadata_field": "metadata",
            "document_id_field": "document_id",
            "score_field": "score",
        }
    return {
        "content_field": "payload.text",
        "vector_field": "",
        "metadata_field": "payload.metadata",
        "document_id_field": "id",
    }


def _get_path(data: Any, path: str | None, default: Any = None) -> Any:
    if not path:
        return default
    value = data
    for part in path.split("."):
        if isinstance(value, dict) and part in value:
            value = value[part]
        else:
            return default
    return value


def _root_field(path: str | None) -> str | None:
    if not path:
        return None
    return path.split(".")[0]


def _safe_identifier(value: str, label: str) -> str:
    if not value or not IDENTIFIER_RE.match(value):
        raise RuntimeError(f"Invalid {label}: {value!r}")
    return value


def sanitize_external_connection(connection: dict[str, Any]) -> dict[str, Any]:
    """Strip credentials before sending connection info to clients."""
    sanitized = {k: v for k, v in connection.items() if k != "auth_config"}
    auth_cfg = connection.get("auth_config") or {}
    sanitized["auth_configured"] = bool(
        isinstance(auth_cfg, dict) and (auth_cfg.get("api_key") or auth_cfg.get("token"))
    )
    return sanitized


def sanitize_kb_external_config(external_config: dict[str, Any] | None) -> dict[str, Any]:
    """Never expose raw API keys or tokens on KnowledgeBase responses."""
    if not isinstance(external_config, dict):
        return {}
    out = {
        k: v
        for k, v in external_config.items()
        if k not in ("api_key", "token", "auth_config", "secret")
    }
    if external_config.get("api_key") or external_config.get("token"):
        out["has_api_key"] = True
    return out


async def get_external_connections(db: AsyncSession) -> list[dict[str, Any]]:
    row = (
        await db.execute(
            select(SystemConfig).where(SystemConfig.key == EXTERNAL_KNOWLEDGE_CONNECTIONS_KEY)
        )
    ).scalar_one_or_none()
    if not row or not isinstance(row.value, list):
        return []
    return [c for c in row.value if isinstance(c, dict)]


async def set_external_connections(db: AsyncSession, connections: list[dict[str, Any]]) -> None:
    now = epoch_now()
    row = (
        await db.execute(
            select(SystemConfig).where(SystemConfig.key == EXTERNAL_KNOWLEDGE_CONNECTIONS_KEY)
        )
    ).scalar_one_or_none()
    if row is None:
        db.add(SystemConfig(key=EXTERNAL_KNOWLEDGE_CONNECTIONS_KEY, value=connections, updated_at=now))
    else:
        row.value = connections
        row.updated_at = now
    await db.flush()


async def get_external_connection_by_id(db: AsyncSession, connection_id: str) -> dict[str, Any] | None:
    connections = await get_external_connections(db)
    return next((c for c in connections if c.get("id") == connection_id), None)


def normalize_connection_payload(
    *,
    name: str,
    provider: str,
    endpoint: str,
    auth_config: dict[str, Any] | None,
    config: dict[str, Any] | None,
    capabilities: dict[str, Any] | None,
    enabled: bool,
    user_id: str,
    existing: dict[str, Any] | None = None,
    forced_id: str | None = None,
) -> dict[str, Any]:
    prov = (provider or "").strip().lower()
    if prov not in EXTERNAL_KNOWLEDGE_PROVIDERS:
        raise ValueError(f"Unsupported external knowledge provider: {provider}")

    clean_name = (name or "").strip()
    if not clean_name:
        raise ValueError("Knowledge source name is required.")

    clean_endpoint = (endpoint or "").strip()
    if not clean_endpoint:
        raise ValueError("Knowledge source endpoint is required.")

    if prov in ("qdrant", "milvus", "custom_http") and not clean_endpoint.startswith(("http://", "https://")):
        raise ValueError("Endpoint must start with http:// or https://")
    if prov == "pgvector" and not clean_endpoint.startswith(("postgresql://", "postgres://")):
        raise ValueError("pgvector endpoint must be a PostgreSQL connection URI (postgresql://...).")

    raw_cfg = config if isinstance(config, dict) else {}
    timeout_val = raw_cfg.get("timeout", 30)
    try:
        timeout_num = max(3, min(120, int(timeout_val)))
    except (TypeError, ValueError):
        timeout_num = 30

    clean_cfg: dict[str, Any] = {"timeout": timeout_num}
    if prov == "milvus" and isinstance(raw_cfg.get("db_name"), str) and raw_cfg["db_name"].strip():
        clean_cfg["db_name"] = raw_cfg["db_name"].strip()

    if prov == "pgvector":
        resolved_auth: dict[str, Any] = {}
    elif auth_config is None:
        resolved_auth = dict(existing.get("auth_config") or {}) if existing else {}
    else:
        resolved_auth = {}
        if isinstance(auth_config, dict):
            key = str(auth_config.get("api_key") or auth_config.get("token") or "").strip()
            if key:
                resolved_auth = {
                    "type": str(auth_config.get("type") or "bearer"),
                    "api_key": key,
                }

    now = epoch_now()
    base = dict(existing) if existing else {}
    return {
        **base,
        "id": forced_id or base.get("id") or str(uuid.uuid4()),
        "name": clean_name,
        "provider": prov,
        "endpoint": clean_endpoint,
        "auth_config": resolved_auth,
        "config": clean_cfg,
        "capabilities": capabilities or base.get("capabilities") or {"retrieve": True},
        "health": base.get("health"),
        "enabled": bool(enabled),
        "created_by": base.get("created_by") or user_id,
        "created_at": base.get("created_at") or now,
        "updated_at": now,
    }


def normalize_source_payload(source: dict[str, Any], provider: str) -> dict[str, Any]:
    prov = (provider or "").strip().lower()
    src_type = str(source.get("type") or ("endpoint" if prov == "custom_http" else "collection")).strip()
    src_name = str(source.get("name") or "").strip()

    if prov != "custom_http":
        if src_type != "collection":
            raise ValueError("Only collection sources are supported for vector database providers.")
        if not src_name:
            raise ValueError("Collection name is required.")
    else:
        src_type = src_type or "endpoint"

    raw_cfg = source.get("config") if isinstance(source.get("config"), dict) else {}
    allowed_keys = {
        "content_field",
        "metadata_field",
        "document_id_field",
        "title_field",
        "source_field",
        "url_field",
        "page_field",
        "score_field",
    }
    if prov in ("qdrant", "milvus"):
        allowed_keys.add("vector_field")
    elif prov == "pgvector":
        allowed_keys.update({"table_name", "collection_field", "vector_field"})
    elif prov == "custom_http":
        allowed_keys.add("results_path")

    clean_cfg: dict[str, Any] = {}
    for k, v in raw_cfg.items():
        if k not in allowed_keys or v is None:
            continue
        if isinstance(v, str):
            sv = v.strip()
            if sv:
                clean_cfg[k] = sv
        else:
            clean_cfg[k] = v

    defaults = get_provider_schema_defaults(prov)
    if not clean_cfg.get("content_field"):
        clean_cfg["content_field"] = defaults.get("content_field", "content")

    if prov in ("milvus", "pgvector") and not clean_cfg.get("vector_field"):
        raise ValueError("Vector field is required for Milvus and pgvector.")
    if prov == "pgvector":
        if not clean_cfg.get("table_name"):
            clean_cfg["table_name"] = defaults["table_name"]
        if not clean_cfg.get("collection_field"):
            clean_cfg["collection_field"] = defaults["collection_field"]
        # Validate SQL identifiers early
        for part in clean_cfg["table_name"].split("."):
            _safe_identifier(part, "table name")
        _safe_identifier(clean_cfg["collection_field"], "collection field")
        _safe_identifier(clean_cfg["content_field"], "content field")
        _safe_identifier(clean_cfg["vector_field"], "vector field")
        if clean_cfg.get("metadata_field"):
            _safe_identifier(clean_cfg["metadata_field"], "metadata field")
        if clean_cfg.get("document_id_field"):
            _safe_identifier(clean_cfg["document_id_field"], "document id field")

    return {
        "type": src_type,
        "name": src_name,
        "config": clean_cfg,
    }


def _normalize_result(
    result: dict[str, Any],
    mapping: dict[str, str],
    *,
    kb_id: str,
    kb_name: str,
    provider: str,
    distance: float | None = None,
    distance_is_lower_better: bool = False,
) -> dict[str, Any]:
    content = _get_path(result, mapping.get("content_field", "content"), "")
    if not content and isinstance(result, dict):
        content = result.get("content") or result.get("text") or result.get("content_with_weight") or ""
    if not isinstance(content, str):
        content = str(content)

    title = _get_path(result, mapping.get("title_field", "title"), None)
    source = _get_path(result, mapping.get("source_field", "source"), None)
    url = _get_path(result, mapping.get("url_field", "url"), None)
    document_id = _get_path(result, mapping.get("document_id_field", "document_id"), None)
    page = _get_path(result, mapping.get("page_field", "page"), None)
    metadata = _get_path(result, mapping.get("metadata_field", "metadata"), {}) or {}
    raw_score = _get_path(result, mapping.get("score_field", "score"), distance)

    if not isinstance(metadata, dict):
        metadata = {"external_metadata": metadata}
    else:
        metadata = dict(metadata)

    # Pull fallback fields from nested metadata if top-level path wasn't populated
    title = title or metadata.get("title") or metadata.get("name")
    source = source or metadata.get("source") or metadata.get("filename")
    url = url or metadata.get("url")
    if page is None and metadata.get("page") is not None:
        page = metadata.get("page")

    source_name = source or title or kb_name
    metadata.update(
        {
            "name": title or source_name,
            "source": source_name,
            "url": url,
            "knowledge_id": kb_id,
            "knowledge_name": kb_name,
            "provider": provider,
            "external": True,
        }
    )
    # External chunks are never local ibot-lite FileRecords even if payload carries a file_id
    metadata.pop("file_id", None)
    if page is not None:
        metadata["page"] = page
    if document_id is not None:
        metadata["document_id"] = str(document_id)

    score_float: float | None = None
    if raw_score is not None:
        try:
            score_float = float(raw_score)
        except (TypeError, ValueError):
            score_float = None

    if score_float is None:
        relevance = 0.5
    elif distance_is_lower_better:
        # pgvector cosine distance <=> is in [0, 2]; convert to higher-is-better similarity
        relevance = max(0.0, min(1.0, 1.0 - score_float))
    else:
        relevance = score_float

    return {
        "content": content,
        "metadata": metadata,
        "distance": score_float,
        "score": relevance,
    }


async def _get_rag_settings(db: AsyncSession) -> dict[str, Any]:
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "rag_settings"))
    ).scalar_one_or_none()
    return dict(row.value) if row and isinstance(row.value, dict) else {}


async def _embed_external_query(db: AsyncSession, query: str) -> list[float]:
    rag_cfg = await _get_rag_settings(db)
    engine = "local" if rag_cfg.get("bypass_embedding") else str(rag_cfg.get("embedding_engine") or "openai")
    model = "local-384" if rag_cfg.get("bypass_embedding") else str(rag_cfg.get("embedding_model") or "local-384").strip()
    query_prefix = str(rag_cfg.get("embedding_query_prefix") or "")

    vectors = await embed_texts(
        [query],
        dim=None,  # Keep native vector dimension to match external collection
        engine=engine,
        api_base=rag_cfg.get("embedding_api_base"),
        api_key=rag_cfg.get("embedding_api_key"),
        model=model,
        prefix=query_prefix,
    )
    if not vectors:
        raise RuntimeError("Embedding function returned no vector.")
    return vectors[0]


async def _retrieve_qdrant(
    db: AsyncSession,
    connection: dict[str, Any],
    auth_config: dict[str, Any],
    kb_id: str,
    kb_name: str,
    source: dict[str, Any],
    query: str,
    count: int,
) -> list[dict[str, Any]]:
    try:
        from qdrant_client import QdrantClient
    except ImportError as exc:
        raise RuntimeError("qdrant-client is not installed") from exc

    collection_name = source.get("name")
    if not collection_name:
        raise RuntimeError("External Qdrant collection is not configured")
    source_config = source.get("config") or {}
    vector_field = source_config.get("vector_field") or None
    timeout = int((connection.get("config") or {}).get("timeout") or 30)

    vector = await _embed_external_query(db, query)

    def _search():
        client = QdrantClient(
            url=connection.get("endpoint"),
            api_key=(auth_config or {}).get("api_key") or None,
            timeout=timeout,
        )
        try:
            return client.query_points(
                collection_name=collection_name,
                query=vector,
                using=vector_field,
                limit=count,
            )
        finally:
            try:
                client.close()
            except Exception:
                pass

    response = await asyncio.to_thread(_search)
    mapping = {
        "content_field": source_config.get("content_field") or "payload.text",
        "metadata_field": source_config.get("metadata_field") or "payload.metadata",
        "document_id_field": source_config.get("document_id_field") or "id",
        "title_field": source_config.get("title_field") or "payload.title",
        "source_field": source_config.get("source_field") or "payload.source",
        "url_field": source_config.get("url_field") or "payload.url",
        "page_field": source_config.get("page_field") or "payload.page",
        "score_field": "score",
    }

    normalized: list[dict[str, Any]] = []
    for point in getattr(response, "points", []) or []:
        dumped = point.model_dump() if hasattr(point, "model_dump") else dict(point)
        normalized.append(
            _normalize_result(
                dumped,
                mapping,
                kb_id=kb_id,
                kb_name=kb_name,
                provider="qdrant",
                distance=getattr(point, "score", None),
                distance_is_lower_better=False,
            )
        )
    return normalized


async def _retrieve_milvus(
    db: AsyncSession,
    connection: dict[str, Any],
    auth_config: dict[str, Any],
    kb_id: str,
    kb_name: str,
    source: dict[str, Any],
    query: str,
    count: int,
) -> list[dict[str, Any]]:
    try:
        from pymilvus import MilvusClient
    except ImportError as exc:
        raise RuntimeError("pymilvus is not installed") from exc

    collection_name = source.get("name")
    if not collection_name:
        raise RuntimeError("Milvus collection is not configured")
    config = connection.get("config") or {}
    source_config = source.get("config") or {}
    vector_field = source_config.get("vector_field") or "vector"
    content_field = source_config.get("content_field") or "data.text"
    metadata_field = source_config.get("metadata_field") or "metadata"

    vector = await _embed_external_query(db, query)

    def _search():
        client_kwargs: dict[str, Any] = {
            "uri": connection.get("endpoint"),
            "timeout": float(config.get("timeout") or 30),
        }
        token = (auth_config or {}).get("api_key") or (auth_config or {}).get("token")
        if token:
            client_kwargs["token"] = token
        if config.get("db_name"):
            client_kwargs["db_name"] = config["db_name"]

        client = MilvusClient(**client_kwargs)
        try:
            output_fields = {
                field
                for field in (
                    _root_field(content_field),
                    _root_field(metadata_field),
                    _root_field(source_config.get("document_id_field")),
                    _root_field(source_config.get("title_field")),
                    _root_field(source_config.get("source_field")),
                    _root_field(source_config.get("url_field")),
                )
                if field and field != vector_field
            }
            return client.search(
                collection_name=collection_name,
                data=[vector],
                anns_field=vector_field,
                limit=count,
                output_fields=list(output_fields),
            )
        finally:
            try:
                client.close()
            except Exception:
                pass

    response = await asyncio.to_thread(_search)
    mapping = {
        "content_field": content_field,
        "metadata_field": metadata_field,
        "document_id_field": source_config.get("document_id_field") or "id",
        "title_field": source_config.get("title_field") or "title",
        "source_field": source_config.get("source_field") or "source",
        "url_field": source_config.get("url_field") or "url",
        "page_field": source_config.get("page_field") or "page",
        "score_field": "distance",
    }

    normalized: list[dict[str, Any]] = []
    for hit in response[0] if response else []:
        item = dict(hit)
        entity = item.get("entity") or {}
        merged = {
            **entity,
            "id": item.get("id") or entity.get("id"),
            "distance": item.get("distance"),
        }
        normalized.append(
            _normalize_result(
                merged,
                mapping,
                kb_id=kb_id,
                kb_name=kb_name,
                provider="milvus",
                distance=item.get("distance"),
                distance_is_lower_better=False,
            )
        )
    return normalized


async def _retrieve_pgvector(
    db: AsyncSession,
    connection: dict[str, Any],
    auth_config: dict[str, Any],
    kb_id: str,
    kb_name: str,
    source: dict[str, Any],
    query: str,
    count: int,
) -> list[dict[str, Any]]:
    try:
        import psycopg
        from pgvector import Vector
        from pgvector.psycopg import register_vector
        from psycopg import sql
        from psycopg.rows import dict_row
    except ImportError as exc:
        raise RuntimeError("psycopg and pgvector are required for pgvector retrieval") from exc

    collection_name = source.get("name")
    if not collection_name:
        raise RuntimeError("pgvector collection is not configured")
    config = connection.get("config") or {}
    source_config = source.get("config") or {}
    table_name = source_config.get("table_name") or "document_chunk"
    collection_field = source_config.get("collection_field") or "collection_name"
    content_field = source_config.get("content_field") or "text"
    vector_field = source_config.get("vector_field") or "vector"
    metadata_field = source_config.get("metadata_field") or "vmetadata"
    document_id_field = source_config.get("document_id_field") or "id"

    vector = await _embed_external_query(db, query)

    def _search():
        table_identifier = sql.SQL(".").join(
            sql.Identifier(_safe_identifier(part, "table name")) for part in table_name.split(".")
        )
        collection_identifier = sql.Identifier(_safe_identifier(collection_field, "collection field"))
        content_identifier = sql.Identifier(_safe_identifier(content_field, "content field"))
        vector_identifier = sql.Identifier(_safe_identifier(vector_field, "vector field"))
        document_id_identifier = sql.Identifier(_safe_identifier(document_id_field, "document id field"))
        metadata_sql = (
            sql.Identifier(_safe_identifier(metadata_field, "metadata field"))
            if metadata_field
            else sql.SQL("'{}'::jsonb")
        )

        with psycopg.connect(
            connection.get("endpoint"),
            row_factory=dict_row,
            connect_timeout=int(config.get("timeout") or 30),
        ) as conn:
            register_vector(conn)
            with conn.cursor() as cur:
                cur.execute(
                    sql.SQL(
                        """
                        SELECT {document_id} AS id,
                               {content} AS content,
                               {metadata} AS metadata,
                               {vector_column} <=> %s AS distance
                        FROM {table_name}
                        WHERE {collection} = %s
                        ORDER BY distance ASC
                        LIMIT %s
                        """
                    ).format(
                        document_id=document_id_identifier,
                        content=content_identifier,
                        metadata=metadata_sql,
                        vector_column=vector_identifier,
                        table_name=table_identifier,
                        collection=collection_identifier,
                    ),
                    (Vector(vector), collection_name, count),
                )
                return cur.fetchall()

    rows = await asyncio.to_thread(_search)
    mapping = {
        "content_field": "content",
        "metadata_field": "metadata",
        "document_id_field": "id",
        "score_field": "distance",
    }
    return [
        _normalize_result(
            dict(row),
            mapping,
            kb_id=kb_id,
            kb_name=kb_name,
            provider="pgvector",
            distance=row.get("distance"),
            distance_is_lower_better=True,
        )
        for row in rows
    ]


async def _retrieve_custom_http(
    db: AsyncSession,
    connection: dict[str, Any],
    auth_config: dict[str, Any],
    kb_id: str,
    kb_name: str,
    source: dict[str, Any],
    query: str,
    count: int,
) -> list[dict[str, Any]]:
    endpoint = str(connection.get("endpoint") or "").strip()
    if not endpoint:
        raise RuntimeError("External HTTP endpoint is not configured")
    config = connection.get("config") or {}
    source_config = source.get("config") or {}
    timeout = float(config.get("timeout") or 30)

    headers = {"Content-Type": "application/json"}
    api_key = (auth_config or {}).get("api_key") or (auth_config or {}).get("token")
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    payload: dict[str, Any] = {
        "query": query,
        "top_k": count,
        "k": count,
    }
    if source.get("name"):
        payload["collection"] = source["name"]
        payload["knowledge_id"] = source["name"]

    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.post(endpoint, headers=headers, json=payload)
        resp.raise_for_status()
        data = resp.json()

    results_path = source_config.get("results_path")
    items: Any = None
    if results_path:
        items = _get_path(data, results_path, [])
    elif isinstance(data, list):
        items = data
    elif isinstance(data, dict):
        items = (
            data.get("results")
            or data.get("records")
            or data.get("documents")
            or _get_path(data, "data.chunks")
            or (data.get("data") if isinstance(data.get("data"), list) else [])
        )

    if not isinstance(items, list):
        items = []

    mapping = {
        "content_field": source_config.get("content_field") or "content",
        "title_field": source_config.get("title_field") or "title",
        "source_field": source_config.get("source_field") or "source",
        "url_field": source_config.get("url_field") or "url",
        "metadata_field": source_config.get("metadata_field") or "metadata",
        "document_id_field": source_config.get("document_id_field") or "document_id",
        "page_field": source_config.get("page_field") or "page",
        "score_field": source_config.get("score_field") or "score",
    }

    normalized: list[dict[str, Any]] = []
    for raw in items[:count]:
        if isinstance(raw, str):
            raw = {"content": raw}
        if not isinstance(raw, dict):
            continue
        normalized.append(
            _normalize_result(
                raw,
                mapping,
                kb_id=kb_id,
                kb_name=kb_name,
                provider="custom_http",
                distance=raw.get("score"),
                distance_is_lower_better=False,
            )
        )
    return normalized


async def retrieve_external_knowledge_for_connection(
    db: AsyncSession,
    *,
    kb_id: str,
    kb_name: str,
    source: dict[str, Any],
    connection: dict[str, Any],
    queries: list[str],
    count: int = 5,
    user_id: str | None = None,
) -> dict[str, Any]:
    if not connection.get("enabled", True):
        raise RuntimeError("External knowledge connection is disabled")

    clean_queries = [q.strip() for q in queries if q and q.strip()]
    if not clean_queries:
        return {"documents": [[]], "metadatas": [[]], "distances": [[]], "hits": [], "latency_ms": 0}

    auth_config = connection.get("auth_config") or {}
    provider = str(connection.get("provider") or "").strip().lower()
    retriever = {
        "qdrant": _retrieve_qdrant,
        "milvus": _retrieve_milvus,
        "pgvector": _retrieve_pgvector,
        "custom_http": _retrieve_custom_http,
    }.get(provider)
    if not retriever:
        raise RuntimeError(f"Unsupported external knowledge provider: {connection.get('provider')}")

    started_at = time.monotonic()
    query_chunks = await asyncio.gather(
        *(
            retriever(db, connection, auth_config, kb_id, kb_name, source, q, count)
            for q in clean_queries
        )
    )

    # Score direction differs per provider and metric, so interleave by rank (matching iBot)
    chunks: list[dict[str, Any]] = []
    seen_contents: set[str] = set()
    for chunks_at_rank in zip_longest(*query_chunks):
        for chunk in chunks_at_rank:
            if chunk and chunk.get("content") and chunk["content"] not in seen_contents:
                seen_contents.add(chunk["content"])
                chunks.append(chunk)
    chunks = chunks[:count]

    latency_ms = round((time.monotonic() - started_at) * 1000)
    log.info(
        "external_knowledge_retrieval knowledge_id=%s connection_id=%s provider=%s user_id=%s latency_ms=%s result_count=%s",
        kb_id,
        connection.get("id"),
        provider,
        user_id,
        latency_ms,
        len(chunks),
    )

    hits = [
        {
            "knowledge_id": kb_id,
            "knowledge_name": kb_name,
            "filename": chunk["metadata"].get("source") or chunk["metadata"].get("name") or kb_name,
            "title": chunk["metadata"].get("name") or kb_name,
            "source": chunk["metadata"].get("source") or kb_name,
            "url": chunk["metadata"].get("url"),
            "page": chunk["metadata"].get("page"),
            "document_id": chunk["metadata"].get("document_id"),
            "provider": provider,
            "external": True,
            "content": chunk["content"],
            "score": float(chunk.get("score", 0.5)),
            "distance": chunk.get("distance"),
            "metadata": chunk["metadata"],
        }
        for chunk in chunks
    ]

    return {
        "documents": [[c["content"] for c in chunks]],
        "metadatas": [[c["metadata"] for c in chunks]],
        "distances": [[c["distance"] for c in chunks]],
        "hits": hits,
        "latency_ms": latency_ms,
    }


def extract_kb_external_descriptor(kb: KnowledgeBase) -> dict[str, Any]:
    """Read normalized external metadata from kb.meta['external'] or legacy kb.external_config."""
    meta_ext = (kb.meta or {}).get("external")
    if isinstance(meta_ext, dict) and meta_ext.get("connection_id"):
        return meta_ext
    ext_cfg = kb.external_config or {}
    if isinstance(ext_cfg, dict) and ext_cfg.get("connection_id"):
        return ext_cfg
    return {}


async def retrieve_external_knowledge(
    db: AsyncSession,
    kb: KnowledgeBase,
    queries: list[str],
    count: int = 5,
    user_id: str | None = None,
) -> dict[str, Any]:
    desc = extract_kb_external_descriptor(kb)
    connection_id = desc.get("connection_id")

    if connection_id:
        connection = await get_external_connection_by_id(db, str(connection_id))
        if not connection:
            raise RuntimeError("External knowledge connection not found")
        source = desc.get("source") or {}
        return await retrieve_external_knowledge_for_connection(
            db,
            kb_id=kb.id,
            kb_name=kb.name,
            source=source,
            connection=connection,
            queries=queries,
            count=count,
            user_id=user_id,
        )

    # Graceful backward compatibility for legacy external_config={"endpoint", "api_key"} rows
    ext_cfg = kb.external_config or {}
    endpoint = str(ext_cfg.get("endpoint") or "").strip()
    if not endpoint:
        raise RuntimeError("External knowledge connection is not configured")
    legacy_conn = {
        "id": f"legacy-{kb.id}",
        "name": kb.name,
        "provider": "custom_http",
        "endpoint": endpoint,
        "auth_config": {"type": "bearer", "api_key": ext_cfg.get("api_key")} if ext_cfg.get("api_key") else {},
        "config": {"timeout": int(ext_cfg.get("timeout") or 15)},
        "enabled": True,
    }
    return await retrieve_external_knowledge_for_connection(
        db,
        kb_id=kb.id,
        kb_name=kb.name,
        source={"type": "endpoint", "name": "", "config": {}},
        connection=legacy_conn,
        queries=queries,
        count=count,
        user_id=user_id,
    )
