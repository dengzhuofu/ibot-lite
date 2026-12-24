"""Knowledge base CRUD, external knowledge sources, directory tree, webpage ingestion, file preview/edit, reset, export, and RAG."""

from __future__ import annotations

import hashlib
import io
import re
import zipfile
from typing import Any, Literal
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import (
    get_owner_names,
    get_user_group_ids,
    has_access,
    normalize_access_grants,
    require_workspace_permission,
    validate_sharing_permissions,
)
from app.core.audit import record_operation_log
from app.core.database import get_db
from app.core.security import get_admin_user, get_verified_user
from app.models.auth import User
from app.models.base import epoch_now
from app.models.knowledge import FileRecord, KnowledgeBase, KnowledgeDirectory, KnowledgeFile
from app.retrieval.external import (
    extract_kb_external_descriptor,
    get_external_connection_by_id,
    get_external_connections,
    normalize_connection_payload,
    normalize_source_payload,
    retrieve_external_knowledge,
    retrieve_external_knowledge_for_connection,
    sanitize_external_connection,
    sanitize_kb_external_config,
    set_external_connections,
)
from app.retrieval.service import ingest_file_into_kb, search_knowledge_bases
from app.retrieval.vectors.factory import SUPPORTED_VECTOR_DBS, get_vector_backend
from app.retrieval.web_search.service import run_web_search

router = APIRouter()


class KnowledgePayload(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str = ""
    vector_db: Literal["pgvector", "chroma", "milvus", "qdrant"] = "pgvector"
    embedding_model: str = "local-384"
    chunk_size: int = Field(default=800, ge=200, le=4000)
    chunk_overlap: int = Field(default=120, ge=0, le=800)
    is_external: bool = False
    external_config: dict = Field(default_factory=dict)
    meta: dict = Field(default_factory=dict)
    access_grants: list[dict] = Field(default_factory=list)


class KnowledgePatchPayload(BaseModel):
    name: str | None = None
    description: str | None = None
    chunk_size: int | None = None
    chunk_overlap: int | None = None
    is_external: bool | None = None
    external_config: dict | None = None
    meta: dict | None = None


class AccessGrantsPayload(BaseModel):
    access_grants: list[dict] = Field(default_factory=list)


class DirectoryPayload(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    parent_id: str | None = None


class DirectoryPatchPayload(BaseModel):
    name: str | None = None
    parent_id: str | None = None


class AttachFilePayload(BaseModel):
    file_id: str
    directory_id: str | None = None


class WebpagePayload(BaseModel):
    url: str = Field(min_length=4)
    directory_id: str | None = None


class FileContentUpdatePayload(BaseModel):
    content: str = ""


class QueryPayload(BaseModel):
    query: str = Field(min_length=1)
    top_k: int = Field(default=5, ge=1, le=20)


class WebSearchTestPayload(BaseModel):
    query: str = Field(min_length=1)
    engine: Literal["tavily", "searxng"] | None = None


# ── External Knowledge Schemas (iBot parity + custom_http) ──────────────────


class ExternalKnowledgeSourceForm(BaseModel):
    type: str = "collection"
    name: str = ""
    config: dict[str, Any] | None = None


class ExternalKnowledgeConnectionForm(BaseModel):
    name: str
    provider: str
    endpoint: str
    auth_config: dict[str, Any] | None = None
    config: dict[str, Any] | None = None
    capabilities: dict[str, Any] | None = None
    enabled: bool = True


class ExternalKnowledgeSourceTestForm(BaseModel):
    connection_id: str | None = None
    connection: ExternalKnowledgeConnectionForm
    source: ExternalKnowledgeSourceForm
    query: str
    count: int = Field(default=5, ge=1, le=20)


class ExternalKnowledgeRetrieveTestForm(BaseModel):
    query: str
    source: ExternalKnowledgeSourceForm | None = None
    count: int = Field(default=5, ge=1, le=20)


class ExternalKnowledgeSourceCreateForm(BaseModel):
    name: str
    description: str = ""
    connection_id: str | None = None
    connection: ExternalKnowledgeConnectionForm | None = None
    source: ExternalKnowledgeSourceForm
    access_grants: list[dict] | None = None
    test_query: str
    test_count: int = Field(default=5, ge=1, le=20)


class ExternalKnowledgeSourceUpdateForm(BaseModel):
    name: str
    description: str = ""
    connection: ExternalKnowledgeConnectionForm
    source: ExternalKnowledgeSourceForm
    access_grants: list[dict] | None = None
    test_query: str
    test_count: int = Field(default=5, ge=1, le=20)


def _html_to_text(html: str) -> str:
    cleaned = re.sub(r"(?is)<(script|style|noscript|svg).*?>.*?</\1>", " ", html)
    cleaned = re.sub(r"(?is)<br\s*/?>|</p>|</div>|</li>|</h[1-6]>", "\n", cleaned)
    cleaned = re.sub(r"(?is)<[^>]+>", " ", cleaned)
    cleaned = re.sub(r"[ \t\r\f\v]+", " ", cleaned)
    cleaned = re.sub(r"\n\s*\n+", "\n\n", cleaned)
    return cleaned.strip()


def _is_external_kb(kb: KnowledgeBase) -> bool:
    return bool(kb.is_external or (kb.meta or {}).get("source") == "external")


def _ensure_not_external(kb: KnowledgeBase) -> None:
    if _is_external_kb(kb):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="External knowledge bases are read-only.",
        )


def _filter_read_only_grants(grants: list[dict] | None) -> list[dict]:
    normalized = normalize_access_grants(grants or [])
    return [g for g in normalized if g.get("permission") == "read"]


async def _get_kb_with_access(
    db: AsyncSession, kb_id: str, user: User, permission: str = "read"
) -> tuple[KnowledgeBase, set[str]]:
    kb = (await db.execute(select(KnowledgeBase).where(KnowledgeBase.id == kb_id))).scalar_one_or_none()
    if kb is None:
        raise HTTPException(status_code=404, detail="Knowledge base not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, kb.user_id, kb.access_grants, user_group_ids, permission):
        raise HTTPException(status_code=403, detail="Not authorized for this knowledge base.")
    return kb, user_group_ids


def _build_external_info(kb: KnowledgeBase, conn_map: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    if not _is_external_kb(kb):
        return None
    desc = extract_kb_external_descriptor(kb)
    conn_id = desc.get("connection_id")
    conn = conn_map.get(str(conn_id)) if conn_id else None
    source = desc.get("source") or {}
    provider = desc.get("provider") or (conn.get("provider") if conn else "custom_http")
    return {
        "connection_id": conn_id,
        "provider": provider,
        "source": source,
        "auth_mode": desc.get("auth_mode") or "service_account",
        "capabilities": desc.get("capabilities") or {"retrieve": True},
        "enabled": conn.get("enabled", True) if conn else True,
        "auth_configured": bool(
            conn and isinstance(conn.get("auth_config"), dict)
            and (conn["auth_config"].get("api_key") or conn["auth_config"].get("token"))
        )
        or bool((kb.external_config or {}).get("api_key")),
        "health": conn.get("health") if conn else None,
        "connection_name": conn.get("name") if conn else kb.name,
    }


async def _count_kbs_using_connection(db: AsyncSession, connection_id: str) -> int:
    rows = (await db.execute(select(KnowledgeBase).where(KnowledgeBase.is_external.is_(True)))).scalars().all()
    count = 0
    for kb in rows:
        desc = extract_kb_external_descriptor(kb)
        if desc.get("connection_id") == connection_id:
            count += 1
    return count


async def _run_external_source_test(
    db: AsyncSession,
    *,
    connection: dict[str, Any],
    source_form: ExternalKnowledgeSourceForm,
    query: str,
    count: int,
    user: User,
) -> tuple[dict[str, Any], dict[str, Any]]:
    if not query or not query.strip():
        raise HTTPException(status_code=400, detail="Test query is required.")
    try:
        source = normalize_source_payload(source_form.model_dump(), connection["provider"])
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        res = await retrieve_external_knowledge_for_connection(
            db,
            kb_id="external-test",
            kb_name=connection.get("name") or "External Knowledge Test",
            source=source,
            connection=connection,
            queries=[query.strip()],
            count=count,
            user_id=user.id,
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"External retrieval test failed: {exc}") from exc

    return source, {
        "ok": True,
        "documents": res.get("documents", [[]])[0],
        "metadatas": res.get("metadatas", [[]])[0],
        "distances": res.get("distances", [[]])[0],
        "hits": res.get("hits", []),
        "latency_ms": res.get("latency_ms", 0),
    }


@router.get("/vector-backends")
async def list_vector_backends(_user: User = Depends(get_verified_user)):
    return {"backends": list(SUPPORTED_VECTOR_DBS)}


# ── Admin External Knowledge Endpoints (must precede /{kb_id}) ──────────────


@router.get("/external/connections")
async def list_external_knowledge_connections(
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    connections = await get_external_connections(db)
    ext_kbs = (await db.execute(select(KnowledgeBase).where(KnowledgeBase.is_external.is_(True)))).scalars().all()
    usage: dict[str, int] = {}
    for kb in ext_kbs:
        cid = extract_kb_external_descriptor(kb).get("connection_id")
        if cid:
            usage[str(cid)] = usage.get(str(cid), 0) + 1

    items = []
    for c in connections:
        s = sanitize_external_connection(c)
        s["knowledge_count"] = usage.get(str(c.get("id")), 0)
        items.append(s)
    return {"items": items, "total": len(items)}


@router.post("/external/connections", status_code=status.HTTP_201_CREATED)
async def create_external_knowledge_connection(
    body: ExternalKnowledgeConnectionForm,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        conn = normalize_connection_payload(
            name=body.name,
            provider=body.provider,
            endpoint=body.endpoint,
            auth_config=body.auth_config,
            config=body.config,
            capabilities=body.capabilities,
            enabled=body.enabled,
            user_id=admin.id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    connections = await get_external_connections(db)
    connections.append(conn)
    await set_external_connections(db, connections)
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="knowledge",
        action="knowledge.external_connection.create",
        summary=f"Created external knowledge connection {conn['name']} ({conn['provider']})",
        target_type="external_knowledge_connection",
        target_id=conn["id"],
    )
    await db.commit()
    return sanitize_external_connection(conn)


@router.patch("/external/connections/{conn_id}")
async def update_external_knowledge_connection(
    conn_id: str,
    body: ExternalKnowledgeConnectionForm,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    connections = await get_external_connections(db)
    idx = next((i for i, c in enumerate(connections) if c.get("id") == conn_id), None)
    if idx is None:
        raise HTTPException(status_code=404, detail="External connection not found.")

    try:
        updated = normalize_connection_payload(
            name=body.name,
            provider=body.provider,
            endpoint=body.endpoint,
            auth_config=body.auth_config,
            config=body.config,
            capabilities=body.capabilities,
            enabled=body.enabled,
            user_id=admin.id,
            existing=connections[idx],
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    connections[idx] = updated
    await set_external_connections(db, connections)
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="knowledge",
        action="knowledge.external_connection.update",
        summary=f"Updated external knowledge connection {updated['name']} (enabled={updated['enabled']})",
        target_type="external_knowledge_connection",
        target_id=conn_id,
    )
    await db.commit()
    return sanitize_external_connection(updated)


@router.delete("/external/connections/{conn_id}")
async def delete_external_knowledge_connection(
    conn_id: str,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    connections = await get_external_connections(db)
    target = next((c for c in connections if c.get("id") == conn_id), None)
    if target is None:
        raise HTTPException(status_code=404, detail="External connection not found.")
    if await _count_kbs_using_connection(db, conn_id) > 0:
        raise HTTPException(
            status_code=400,
            detail="External connection is still used by knowledge bases.",
        )

    await set_external_connections(db, [c for c in connections if c.get("id") != conn_id])
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="knowledge",
        action="knowledge.external_connection.delete",
        summary=f"Deleted external knowledge connection {target.get('name')}",
        target_type="external_knowledge_connection",
        target_id=conn_id,
    )
    await db.commit()
    return {"status": "ok"}


@router.post("/external/source/test")
async def test_external_knowledge_source(
    body: ExternalKnowledgeSourceTestForm,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    existing = None
    if body.connection_id:
        existing = await get_external_connection_by_id(db, body.connection_id)
        if not existing:
            raise HTTPException(status_code=404, detail="External connection not found.")

    try:
        conn = normalize_connection_payload(
            name=body.connection.name,
            provider=body.connection.provider,
            endpoint=body.connection.endpoint,
            auth_config=body.connection.auth_config,
            config=body.connection.config,
            capabilities=body.connection.capabilities,
            enabled=True,  # Always allow testing even if currently toggled disabled
            user_id=admin.id,
            existing=existing,
            forced_id=existing["id"] if existing else "external-test",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    _, result = await _run_external_source_test(
        db,
        connection=conn,
        source_form=body.source,
        query=body.query,
        count=body.count,
        user=admin,
    )
    return result


@router.post("/external/connections/{conn_id}/retrieve-test")
async def test_external_connection_retrieval(
    conn_id: str,
    body: ExternalKnowledgeRetrieveTestForm,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    conn = await get_external_connection_by_id(db, conn_id)
    if not conn:
        raise HTTPException(status_code=404, detail="External connection not found.")
    source_form = body.source or ExternalKnowledgeSourceForm(name="", config={})
    _, result = await _run_external_source_test(
        db,
        connection=conn,
        source_form=source_form,
        query=body.query,
        count=body.count,
        user=admin,
    )
    return result


@router.post("/external/source/create", status_code=status.HTTP_201_CREATED)
async def create_external_knowledge_source(
    body: ExternalKnowledgeSourceCreateForm,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    clean_name = body.name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Knowledge name is required.")

    connections = await get_external_connections(db)
    reusing_existing = False
    if body.connection_id:
        conn = next((c for c in connections if c.get("id") == body.connection_id), None)
        if conn is None:
            raise HTTPException(status_code=404, detail="External connection not found.")
        reusing_existing = True
    else:
        if body.connection is None:
            raise HTTPException(status_code=400, detail="Connection configuration is required.")
        try:
            conn = normalize_connection_payload(
                name=body.connection.name or clean_name,
                provider=body.connection.provider,
                endpoint=body.connection.endpoint,
                auth_config=body.connection.auth_config,
                config=body.connection.config,
                capabilities=body.connection.capabilities,
                enabled=body.connection.enabled,
                user_id=admin.id,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    source, test_result = await _run_external_source_test(
        db,
        connection={**conn, "enabled": True},
        source_form=body.source,
        query=body.test_query,
        count=body.test_count,
        user=admin,
    )
    if not test_result.get("documents"):
        raise HTTPException(status_code=400, detail="Test query returned no results.")

    now = epoch_now()
    conn["health"] = {
        "ok": True,
        "checked_at": now,
        "latency_ms": test_result.get("latency_ms", 0),
        "result_count": len(test_result.get("documents") or []),
    }

    grants = await validate_sharing_permissions(db, admin, body.access_grants or [], "knowledge")
    grants = _filter_read_only_grants(grants)

    if reusing_existing:
        connections = [conn if c.get("id") == conn["id"] else c for c in connections]
    else:
        connections.append(conn)
    await set_external_connections(db, connections)

    ext_meta = {
        "connection_id": conn["id"],
        "source": source,
        "provider": conn["provider"],
        "auth_mode": "service_account",
        "capabilities": {"retrieve": True},
    }
    kb = KnowledgeBase(
        user_id=admin.id,
        name=clean_name,
        description=body.description.strip(),
        vector_db="pgvector",
        embedding_model="external",
        chunk_size=800,
        chunk_overlap=120,
        is_external=True,
        external_config={
            "connection_id": conn["id"],
            "provider": conn["provider"],
            "source": source,
        },
        meta={
            "source": "external",
            "read_only": True,
            "external": ext_meta,
        },
        access_grants=grants,
        created_at=now,
        updated_at=now,
    )
    db.add(kb)
    await db.flush()
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="knowledge",
        action="knowledge.external.create",
        summary=f"Connected external knowledge source {kb.name} ({conn['provider']})",
        target_type="knowledge",
        target_id=kb.id,
    )
    await db.commit()

    return {
        "id": kb.id,
        "user_id": kb.user_id,
        "name": kb.name,
        "description": kb.description,
        "vector_db": kb.vector_db,
        "is_external": True,
        "external_config": sanitize_kb_external_config(kb.external_config),
        "external_info": _build_external_info(kb, {conn["id"]: conn}),
        "meta": kb.meta,
        "access_grants": grants,
        "write_access": False,
        "can_manage": True,
        "file_count": 0,
        "created_at": kb.created_at,
        "updated_at": kb.updated_at,
    }


@router.patch("/external/source/{kb_id}")
async def update_external_knowledge_source(
    kb_id: str,
    body: ExternalKnowledgeSourceUpdateForm,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    kb = (await db.execute(select(KnowledgeBase).where(KnowledgeBase.id == kb_id))).scalar_one_or_none()
    if kb is None or not _is_external_kb(kb):
        raise HTTPException(status_code=404, detail="External knowledge base not found.")

    clean_name = body.name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Knowledge name is required.")

    desc = extract_kb_external_descriptor(kb)
    conn_id = desc.get("connection_id")
    connections = await get_external_connections(db)
    idx = next((i for i, c in enumerate(connections) if c.get("id") == conn_id), None)

    existing_conn = connections[idx] if idx is not None else None
    try:
        updated_conn = normalize_connection_payload(
            name=body.connection.name or clean_name,
            provider=body.connection.provider,
            endpoint=body.connection.endpoint,
            auth_config=body.connection.auth_config,
            config=body.connection.config,
            capabilities=body.connection.capabilities,
            enabled=body.connection.enabled,
            user_id=admin.id,
            existing=existing_conn,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    source, test_result = await _run_external_source_test(
        db,
        connection={**updated_conn, "enabled": True},
        source_form=body.source,
        query=body.test_query,
        count=body.test_count,
        user=admin,
    )
    if not test_result.get("documents"):
        raise HTTPException(status_code=400, detail="Test query returned no results.")

    now = epoch_now()
    updated_conn["health"] = {
        "ok": True,
        "checked_at": now,
        "latency_ms": test_result.get("latency_ms", 0),
        "result_count": len(test_result.get("documents") or []),
    }

    if idx is not None:
        connections[idx] = updated_conn
    else:
        connections.append(updated_conn)
    await set_external_connections(db, connections)

    ext_meta = {
        "connection_id": updated_conn["id"],
        "source": source,
        "provider": updated_conn["provider"],
        "auth_mode": "service_account",
        "capabilities": {"retrieve": True},
    }
    kb.name = clean_name
    kb.description = body.description.strip()
    kb.is_external = True
    kb.external_config = {
        "connection_id": updated_conn["id"],
        "provider": updated_conn["provider"],
        "source": source,
    }
    kb.meta = {
        **(kb.meta or {}),
        "source": "external",
        "read_only": True,
        "external": ext_meta,
    }
    if body.access_grants is not None:
        grants = await validate_sharing_permissions(db, admin, body.access_grants, "knowledge")
        kb.access_grants = _filter_read_only_grants(grants)
    kb.updated_at = now

    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="knowledge",
        action="knowledge.external.update",
        summary=f"Updated external knowledge source {kb.name} ({updated_conn['provider']})",
        target_type="knowledge",
        target_id=kb.id,
    )
    await db.commit()

    return {
        "id": kb.id,
        "user_id": kb.user_id,
        "name": kb.name,
        "description": kb.description,
        "vector_db": kb.vector_db,
        "is_external": True,
        "external_config": sanitize_kb_external_config(kb.external_config),
        "external_info": _build_external_info(kb, {updated_conn["id"]: updated_conn}),
        "meta": kb.meta,
        "access_grants": normalize_access_grants(kb.access_grants),
        "write_access": False,
        "can_manage": True,
        "file_count": 0,
        "updated_at": kb.updated_at,
    }


# ── Standard Knowledge Base Endpoints ───────────────────────────────────────


@router.get("/")
async def list_knowledge_bases(
    page: int = 0,
    limit: int = 0,
    source: Literal["local", "external"] | None = None,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    user_group_ids = await get_user_group_ids(db, user.id)
    rows = (
        await db.execute(select(KnowledgeBase).order_by(KnowledgeBase.updated_at.desc()))
    ).scalars().all()
    visible = [kb for kb in rows if has_access(user, kb.user_id, kb.access_grants, user_group_ids, "read")]
    if source == "external":
        visible = [kb for kb in visible if _is_external_kb(kb)]
    elif source == "local":
        visible = [kb for kb in visible if not _is_external_kb(kb)]

    if limit > 0:
        start = max(0, (max(1, page) - 1) * limit)
        visible = visible[start : start + limit]

    owner_names = await get_owner_names(db, {kb.user_id for kb in visible})
    connections = await get_external_connections(db)
    conn_map = {str(c.get("id")): c for c in connections if c.get("id")}

    out = []
    for kb in visible:
        is_ext = _is_external_kb(kb)
        file_count = 0
        if not is_ext:
            file_count = (
                await db.execute(
                    select(func.count(KnowledgeFile.id)).where(KnowledgeFile.knowledge_id == kb.id)
                )
            ).scalar_one() or 0
        grants = normalize_access_grants(kb.access_grants)
        local_write = has_access(user, kb.user_id, grants, user_group_ids, "write")
        out.append(
            {
                "id": kb.id,
                "user_id": kb.user_id,
                "owner_name": owner_names.get(kb.user_id, ""),
                "name": kb.name,
                "description": kb.description,
                "vector_db": kb.vector_db,
                "embedding_model": kb.embedding_model,
                "chunk_size": kb.chunk_size,
                "chunk_overlap": kb.chunk_overlap,
                "is_external": is_ext,
                "external_config": sanitize_kb_external_config(kb.external_config),
                "external_info": _build_external_info(kb, conn_map),
                "meta": kb.meta or {},
                "access_grants": grants,
                "write_access": False if is_ext else local_write,
                "can_manage": (user.role == "admin") if is_ext else local_write,
                "file_count": file_count,
                "created_at": kb.created_at,
                "updated_at": kb.updated_at,
            }
        )
    return out


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_knowledge_base(
    body: KnowledgePayload,
    request: Request,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    if body.is_external or (body.meta or {}).get("source") == "external":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN if user.role != "admin" else status.HTTP_400_BAD_REQUEST,
            detail="External knowledge sources must be created by an administrator via Admin Settings -> Integrations.",
        )

    await require_workspace_permission(db, user, "knowledge")
    grants = await validate_sharing_permissions(db, user, body.access_grants, "knowledge")
    now = epoch_now()
    kb = KnowledgeBase(
        user_id=user.id,
        name=body.name.strip(),
        description=body.description.strip(),
        vector_db=body.vector_db,
        embedding_model=body.embedding_model,
        chunk_size=body.chunk_size,
        chunk_overlap=body.chunk_overlap,
        is_external=False,
        external_config={},
        meta=body.meta,
        access_grants=grants,
        created_at=now,
        updated_at=now,
    )
    db.add(kb)
    await db.flush()
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="workspace",
        module="knowledge",
        action="knowledge.create",
        summary=f"Created knowledge base {kb.name} ({kb.vector_db})",
        target_type="knowledge",
        target_id=kb.id,
    )
    await db.commit()
    return {
        "id": kb.id,
        "name": kb.name,
        "description": kb.description,
        "vector_db": kb.vector_db,
        "is_external": False,
        "external_config": {},
        "external_info": None,
        "meta": kb.meta or {},
        "access_grants": grants,
        "write_access": True,
        "can_manage": True,
        "file_count": 0,
    }


@router.patch("/{kb_id}")
async def update_knowledge_base(
    kb_id: str,
    body: KnowledgePatchPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    if _is_external_kb(kb):
        if user.role != "admin":
            raise HTTPException(status_code=403, detail="Only administrators can modify external knowledge bases.")
        if (
            body.meta is not None
            or body.external_config is not None
            or body.is_external is not None
            or body.chunk_size is not None
            or body.chunk_overlap is not None
        ):
            raise HTTPException(
                status_code=400,
                detail="External knowledge bases are read-only. Update connection settings via Admin Settings.",
            )
        if body.name is not None and body.name.strip():
            kb.name = body.name.strip()
        if body.description is not None:
            kb.description = body.description.strip()
        kb.updated_at = epoch_now()
        await db.commit()
        return {
            "id": kb.id,
            "name": kb.name,
            "description": kb.description,
            "is_external": True,
            "external_config": sanitize_kb_external_config(kb.external_config),
            "meta": kb.meta or {},
            "updated_at": kb.updated_at,
        }

    if body.is_external:
        raise HTTPException(status_code=400, detail="Cannot convert a local knowledge base into an external source.")
    if body.name is not None and body.name.strip():
        kb.name = body.name.strip()
    if body.description is not None:
        kb.description = body.description.strip()
    if body.chunk_size is not None:
        kb.chunk_size = max(200, min(4000, body.chunk_size))
    if body.chunk_overlap is not None:
        kb.chunk_overlap = max(0, min(800, body.chunk_overlap))
    if body.meta is not None:
        kb.meta = body.meta
    kb.updated_at = epoch_now()
    await db.commit()
    return {
        "id": kb.id,
        "name": kb.name,
        "description": kb.description,
        "chunk_size": kb.chunk_size,
        "chunk_overlap": kb.chunk_overlap,
        "is_external": False,
        "external_config": {},
        "meta": kb.meta or {},
        "updated_at": kb.updated_at,
    }


@router.put("/{kb_id}/access")
async def update_knowledge_access(
    kb_id: str,
    body: AccessGrantsPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    is_ext = _is_external_kb(kb)
    if is_ext and user.role != "admin":
        raise HTTPException(status_code=403, detail="Only administrators can change access for external knowledge bases.")

    grants = await validate_sharing_permissions(db, user, body.access_grants, "knowledge")
    if is_ext:
        grants = _filter_read_only_grants(grants)
    kb.access_grants = grants
    kb.updated_at = epoch_now()
    await db.commit()
    return {"id": kb.id, "access_grants": kb.access_grants}


@router.get("/{kb_id}")
async def get_knowledge_detail(
    kb_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, user_group_ids = await _get_kb_with_access(db, kb_id, user, "read")
    is_ext = _is_external_kb(kb)

    dirs = []
    links = []
    conn_map: dict[str, dict[str, Any]] = {}
    if is_ext:
        connections = await get_external_connections(db)
        conn_map = {str(c.get("id")): c for c in connections if c.get("id")}
    else:
        dirs = (
            await db.execute(
                select(KnowledgeDirectory)
                .where(KnowledgeDirectory.knowledge_id == kb_id)
                .order_by(KnowledgeDirectory.name.asc())
            )
        ).scalars().all()
        links = (
            await db.execute(
                select(KnowledgeFile, FileRecord)
                .join(FileRecord, FileRecord.id == KnowledgeFile.file_id)
                .where(KnowledgeFile.knowledge_id == kb_id)
                .order_by(KnowledgeFile.created_at.desc())
            )
        ).all()

    local_write = has_access(user, kb.user_id, kb.access_grants, user_group_ids, "write")
    return {
        "id": kb.id,
        "name": kb.name,
        "description": kb.description,
        "vector_db": kb.vector_db,
        "embedding_model": kb.embedding_model,
        "chunk_size": kb.chunk_size,
        "chunk_overlap": kb.chunk_overlap,
        "is_external": is_ext,
        "external_config": sanitize_kb_external_config(kb.external_config),
        "external_info": _build_external_info(kb, conn_map),
        "meta": kb.meta or {},
        "access_grants": normalize_access_grants(kb.access_grants),
        "write_access": False if is_ext else local_write,
        "can_manage": (user.role == "admin") if is_ext else local_write,
        "directories": [
            {"id": d.id, "parent_id": d.parent_id, "name": d.name, "created_at": d.created_at}
            for d in dirs
        ],
        "files": [
            {
                "id": link.id,
                "file_id": f.id,
                "directory_id": link.directory_id,
                "filename": f.filename,
                "content_type": f.content_type,
                "size_bytes": f.size_bytes,
                "status": link.status,
                "chunk_count": link.chunk_count,
                "error_message": link.error_message,
                "created_at": link.created_at,
            }
            for link, f in links
        ],
    }


@router.post("/{kb_id}/directories", status_code=status.HTTP_201_CREATED)
async def create_directory(
    kb_id: str,
    body: DirectoryPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    _ensure_not_external(kb)
    d = KnowledgeDirectory(
        knowledge_id=kb_id,
        parent_id=body.parent_id,
        name=body.name.strip(),
        created_at=epoch_now(),
    )
    db.add(d)
    await db.commit()
    return {"id": d.id, "parent_id": d.parent_id, "name": d.name, "created_at": d.created_at}


@router.patch("/{kb_id}/directories/{dir_id}")
async def update_directory(
    kb_id: str,
    dir_id: str,
    body: DirectoryPatchPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    _ensure_not_external(kb)
    d = (
        await db.execute(
            select(KnowledgeDirectory).where(
                KnowledgeDirectory.id == dir_id, KnowledgeDirectory.knowledge_id == kb_id
            )
        )
    ).scalar_one_or_none()
    if d is None:
        raise HTTPException(status_code=404, detail="Directory not found.")
    if body.name is not None and body.name.strip():
        d.name = body.name.strip()
    if body.parent_id is not None:
        d.parent_id = body.parent_id or None
    await db.commit()
    return {"id": d.id, "parent_id": d.parent_id, "name": d.name}


@router.delete("/{kb_id}/directories/{dir_id}")
async def delete_directory(
    kb_id: str,
    dir_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    _ensure_not_external(kb)
    d = (
        await db.execute(
            select(KnowledgeDirectory).where(
                KnowledgeDirectory.id == dir_id, KnowledgeDirectory.knowledge_id == kb_id
            )
        )
    ).scalar_one_or_none()
    if d is None:
        raise HTTPException(status_code=404, detail="Directory not found.")
    await db.delete(d)
    await db.commit()
    return {"status": "ok"}


@router.post("/{kb_id}/files")
async def add_file_to_knowledge(
    kb_id: str,
    body: AttachFilePayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    _ensure_not_external(kb)
    file_rec = (
        await db.execute(select(FileRecord).where(FileRecord.id == body.file_id))
    ).scalar_one_or_none()
    if file_rec is None:
        raise HTTPException(status_code=404, detail="File not found.")

    kb_meta = kb.meta or {}
    max_count = kb_meta.get("max_file_count")
    if isinstance(max_count, int) and max_count > 0:
        cur_count = (
            await db.execute(
                select(func.count(KnowledgeFile.id)).where(KnowledgeFile.knowledge_id == kb_id)
            )
        ).scalar_one() or 0
        if cur_count >= max_count:
            raise HTTPException(status_code=400, detail=f"Knowledge base file limit ({max_count}) reached.")
    max_size_mb = kb_meta.get("max_file_size")
    if isinstance(max_size_mb, (int, float)) and max_size_mb > 0:
        if file_rec.size_bytes > int(max_size_mb * 1024 * 1024):
            raise HTTPException(status_code=400, detail=f"File exceeds limit ({max_size_mb} MB).")

    status_label = "indexed"
    err_msg = None
    chunk_count = 0
    try:
        chunk_count = await ingest_file_into_kb(db, kb, file_rec)
    except Exception as exc:
        status_label = "failed"
        err_msg = str(exc)[:500]

    existing = (
        await db.execute(
            select(KnowledgeFile).where(
                KnowledgeFile.knowledge_id == kb_id,
                KnowledgeFile.file_id == file_rec.id,
            )
        )
    ).scalar_one_or_none()
    if existing is None:
        link = KnowledgeFile(
            knowledge_id=kb_id,
            directory_id=body.directory_id,
            file_id=file_rec.id,
            status=status_label,
            chunk_count=chunk_count,
            error_message=err_msg,
            created_at=epoch_now(),
        )
        db.add(link)
    else:
        existing.directory_id = body.directory_id
        existing.status = status_label
        existing.chunk_count = chunk_count
        existing.error_message = err_msg

    kb.updated_at = epoch_now()
    await db.commit()
    return {"status": status_label, "chunk_count": chunk_count, "error": err_msg}


@router.post("/{kb_id}/webpage")
async def ingest_webpage_to_knowledge(
    kb_id: str,
    body: WebpagePayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    _ensure_not_external(kb)
    raw_url = body.url.strip()
    if "://" not in raw_url:
        raw_url = f"https://{raw_url}"
    parsed = urlsplit(raw_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Only http:// and https:// URLs are supported.")

    try:
        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
            resp = await client.get(raw_url, headers={"User-Agent": "iBot-Enterprise/1.0"})
            resp.raise_for_status()
            text_content = _html_to_text(resp.text)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to fetch webpage: {exc}") from exc

    if not text_content:
        raise HTTPException(status_code=400, detail="Webpage returned no extractable text content.")

    encoded = text_content.encode("utf-8")
    slug = re.sub(r"[^a-zA-Z0-9._-]+", "_", f"{parsed.hostname}{parsed.path}".strip("/"))[:120] or "webpage"
    filename = f"{slug}.md"
    now = epoch_now()
    file_rec = FileRecord(
        user_id=user.id,
        filename=filename,
        content_type="text/markdown",
        size_bytes=len(encoded),
        storage_path=f"url://{raw_url}",
        sha256=hashlib.sha256(encoded).hexdigest(),
        extracted_text=text_content,
        meta={"source_url": raw_url},
        created_at=now,
    )
    db.add(file_rec)
    await db.flush()

    status_label = "indexed"
    err_msg = None
    chunk_count = 0
    try:
        chunk_count = await ingest_file_into_kb(db, kb, file_rec)
    except Exception as exc:
        status_label = "failed"
        err_msg = str(exc)[:500]

    link = KnowledgeFile(
        knowledge_id=kb_id,
        directory_id=body.directory_id,
        file_id=file_rec.id,
        status=status_label,
        chunk_count=chunk_count,
        error_message=err_msg,
        created_at=now,
    )
    db.add(link)
    kb.updated_at = now
    await db.commit()
    return {
        "file_id": file_rec.id,
        "filename": filename,
        "status": status_label,
        "chunk_count": chunk_count,
        "error": err_msg,
    }


@router.get("/{kb_id}/files/{file_id}/content")
async def get_knowledge_file_content(
    kb_id: str,
    file_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "read")
    _ensure_not_external(kb)
    row = (
        await db.execute(
            select(KnowledgeFile, FileRecord)
            .join(FileRecord, FileRecord.id == KnowledgeFile.file_id)
            .where(KnowledgeFile.knowledge_id == kb_id, KnowledgeFile.file_id == file_id)
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="File not found in this knowledge base.")
    link, f = row
    return {
        "file_id": f.id,
        "filename": f.filename,
        "content_type": f.content_type,
        "size_bytes": f.size_bytes,
        "content": f.extracted_text or "",
        "chunk_count": link.chunk_count,
        "status": link.status,
        "meta": f.meta or {},
    }


@router.put("/{kb_id}/files/{file_id}/content")
async def update_knowledge_file_content(
    kb_id: str,
    file_id: str,
    body: FileContentUpdatePayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    _ensure_not_external(kb)
    row = (
        await db.execute(
            select(KnowledgeFile, FileRecord)
            .join(FileRecord, FileRecord.id == KnowledgeFile.file_id)
            .where(KnowledgeFile.knowledge_id == kb_id, KnowledgeFile.file_id == file_id)
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="File not found in this knowledge base.")
    link, f = row
    f.extracted_text = body.content
    f.size_bytes = len(body.content.encode("utf-8"))
    f.sha256 = hashlib.sha256(body.content.encode("utf-8")).hexdigest()

    try:
        backend = get_vector_backend(kb.vector_db)
        await backend.delete_file_chunks(db, kb_id, file_id)
    except Exception:
        pass

    status_label = "indexed"
    err_msg = None
    chunk_count = 0
    try:
        chunk_count = await ingest_file_into_kb(db, kb, f)
    except Exception as exc:
        status_label = "failed"
        err_msg = str(exc)[:500]

    link.status = status_label
    link.chunk_count = chunk_count
    link.error_message = err_msg
    kb.updated_at = epoch_now()
    await db.commit()
    return {
        "file_id": f.id,
        "content": f.extracted_text or "",
        "chunk_count": chunk_count,
        "status": status_label,
        "error": err_msg,
    }


@router.post("/{kb_id}/reset")
async def reset_knowledge_base(
    kb_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    _ensure_not_external(kb)
    links = (
        await db.execute(select(KnowledgeFile).where(KnowledgeFile.knowledge_id == kb_id))
    ).scalars().all()
    backend = get_vector_backend(kb.vector_db)
    for link in links:
        try:
            await backend.delete_file_chunks(db, kb_id, link.file_id)
        except Exception:
            pass
    await db.execute(delete(KnowledgeFile).where(KnowledgeFile.knowledge_id == kb_id))
    await db.execute(delete(KnowledgeDirectory).where(KnowledgeDirectory.knowledge_id == kb_id))
    kb.updated_at = epoch_now()
    await db.commit()
    return {"status": "ok"}


@router.get("/{kb_id}/export")
async def export_knowledge_base_zip(
    kb_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "read")
    _ensure_not_external(kb)
    dirs = (
        await db.execute(select(KnowledgeDirectory).where(KnowledgeDirectory.knowledge_id == kb_id))
    ).scalars().all()
    dir_map = {d.id: d for d in dirs}

    def resolve_dir_path(dir_id: str | None) -> str:
        parts: list[str] = []
        seen: set[str] = set()
        cur = dir_id
        while cur and cur in dir_map and cur not in seen:
            seen.add(cur)
            parts.append(dir_map[cur].name)
            cur = dir_map[cur].parent_id
        return "/".join(reversed(parts))

    links = (
        await db.execute(
            select(KnowledgeFile, FileRecord)
            .join(FileRecord, FileRecord.id == KnowledgeFile.file_id)
            .where(KnowledgeFile.knowledge_id == kb_id)
        )
    ).all()

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for link, f in links:
            prefix = resolve_dir_path(link.directory_id)
            arcname = f"{prefix}/{f.filename}" if prefix else f.filename
            zf.writestr(arcname, f.extracted_text or "")
    buf.seek(0)
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", kb.name) or "knowledge"
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}.zip"'},
    )


@router.delete("/{kb_id}/files/{file_id}")
async def remove_file_from_knowledge(
    kb_id: str,
    file_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    _ensure_not_external(kb)
    link = (
        await db.execute(
            select(KnowledgeFile).where(
                KnowledgeFile.knowledge_id == kb_id,
                KnowledgeFile.file_id == file_id,
            )
        )
    ).scalar_one_or_none()
    if link:
        await db.delete(link)
    try:
        backend = get_vector_backend(kb.vector_db)
        await backend.delete_file_chunks(db, kb_id, file_id)
    except Exception:
        pass
    await db.commit()
    return {"status": "ok"}


@router.post("/{kb_id}/query")
async def query_knowledge_base(
    kb_id: str,
    body: QueryPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "read")
    if _is_external_kb(kb):
        try:
            res = await retrieve_external_knowledge(
                db,
                kb,
                queries=[body.query.strip()],
                count=body.top_k,
                user_id=user.id,
            )
            return {
                "query": body.query,
                "results": res.get("hits", []),
                "latency_ms": res.get("latency_ms", 0),
                "external": True,
            }
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"External retrieval failed: {exc}") from exc

    hits = await search_knowledge_bases(db, [kb_id], body.query, top_k=body.top_k, user_id=user.id)
    return {"query": body.query, "results": hits, "external": False}


@router.post("/web-search")
async def web_search_endpoint(
    body: WebSearchTestPayload,
    _user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        results = await run_web_search(db, body.query, engine_override=body.engine)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"query": body.query, "results": results}


@router.delete("/{kb_id}")
async def delete_knowledge_base(
    kb_id: str,
    request: Request,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    is_ext = _is_external_kb(kb)
    if is_ext and user.role != "admin":
        raise HTTPException(status_code=403, detail="Only administrators can delete external knowledge bases.")

    conn_id = extract_kb_external_descriptor(kb).get("connection_id") if is_ext else None
    kb_name = kb.name
    await db.delete(kb)
    await db.flush()

    # Clean up orphaned external connection if no remaining KB uses it (matching iBot)
    if is_ext and conn_id and await _count_kbs_using_connection(db, str(conn_id)) == 0:
        connections = await get_external_connections(db)
        remaining = [c for c in connections if c.get("id") != conn_id]
        if len(remaining) != len(connections):
            await set_external_connections(db, remaining)

    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="admin" if is_ext else "workspace",
        module="knowledge",
        action="knowledge.external.delete" if is_ext else "knowledge.delete",
        summary=f"Deleted {'external ' if is_ext else ''}knowledge base {kb_name}",
        target_type="knowledge",
        target_id=kb_id,
    )
    await db.commit()
    return {"status": "ok"}
