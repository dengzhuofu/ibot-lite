"""Knowledge base CRUD, directory tree, webpage ingestion, file preview/edit, reset, export, and RAG."""

from __future__ import annotations

import hashlib
import io
import re
import zipfile
from typing import Literal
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
from app.core.security import get_verified_user
from app.models.auth import User
from app.models.base import epoch_now
from app.models.knowledge import FileRecord, KnowledgeBase, KnowledgeDirectory, KnowledgeFile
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


def _html_to_text(html: str) -> str:
    cleaned = re.sub(r"(?is)<(script|style|noscript|svg).*?>.*?</\1>", " ", html)
    cleaned = re.sub(r"(?is)<br\s*/?>|</p>|</div>|</li>|</h[1-6]>", "\n", cleaned)
    cleaned = re.sub(r"(?is)<[^>]+>", " ", cleaned)
    cleaned = re.sub(r"[ \t\r\f\v]+", " ", cleaned)
    cleaned = re.sub(r"\n\s*\n+", "\n\n", cleaned)
    return cleaned.strip()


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


@router.get("/vector-backends")
async def list_vector_backends(_user: User = Depends(get_verified_user)):
    return {"backends": list(SUPPORTED_VECTOR_DBS)}


@router.get("/")
async def list_knowledge_bases(
    page: int = 0,
    limit: int = 0,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    user_group_ids = await get_user_group_ids(db, user.id)
    rows = (
        await db.execute(select(KnowledgeBase).order_by(KnowledgeBase.updated_at.desc()))
    ).scalars().all()
    visible = [kb for kb in rows if has_access(user, kb.user_id, kb.access_grants, user_group_ids, "read")]
    if limit > 0:
        start = max(0, (max(1, page) - 1) * limit)
        visible = visible[start : start + limit]
    owner_names = await get_owner_names(db, {kb.user_id for kb in visible})
    out = []
    for kb in visible:
        file_count = (
            await db.execute(
                select(func.count(KnowledgeFile.id)).where(KnowledgeFile.knowledge_id == kb.id)
            )
        ).scalar_one() or 0
        grants = normalize_access_grants(kb.access_grants)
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
                "is_external": kb.is_external,
                "external_config": kb.external_config or {},
                "meta": kb.meta or {},
                "access_grants": grants,
                "write_access": has_access(user, kb.user_id, grants, user_group_ids, "write"),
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
        is_external=body.is_external,
        external_config=body.external_config,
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
        "is_external": kb.is_external,
        "external_config": kb.external_config or {},
        "meta": kb.meta or {},
        "access_grants": grants,
        "write_access": True,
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
    if body.name is not None and body.name.strip():
        kb.name = body.name.strip()
    if body.description is not None:
        kb.description = body.description.strip()
    if body.chunk_size is not None:
        kb.chunk_size = max(200, min(4000, body.chunk_size))
    if body.chunk_overlap is not None:
        kb.chunk_overlap = max(0, min(800, body.chunk_overlap))
    if body.is_external is not None:
        kb.is_external = body.is_external
    if body.external_config is not None:
        kb.external_config = body.external_config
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
        "is_external": kb.is_external,
        "external_config": kb.external_config or {},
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
    kb.access_grants = await validate_sharing_permissions(db, user, body.access_grants, "knowledge")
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

    return {
        "id": kb.id,
        "name": kb.name,
        "description": kb.description,
        "vector_db": kb.vector_db,
        "embedding_model": kb.embedding_model,
        "chunk_size": kb.chunk_size,
        "chunk_overlap": kb.chunk_overlap,
        "is_external": kb.is_external,
        "external_config": kb.external_config or {},
        "meta": kb.meta or {},
        "access_grants": normalize_access_grants(kb.access_grants),
        "write_access": has_access(user, kb.user_id, kb.access_grants, user_group_ids, "write"),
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
    await _get_kb_with_access(db, kb_id, user, "write")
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
    await _get_kb_with_access(db, kb_id, user, "write")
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
    await _get_kb_with_access(db, kb_id, user, "write")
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
    file_rec = (
        await db.execute(select(FileRecord).where(FileRecord.id == body.file_id))
    ).scalar_one_or_none()
    if file_rec is None:
        raise HTTPException(status_code=404, detail="File not found.")

    # Enforce optional max_file_count / max_file_size limits from kb.meta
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
    await _get_kb_with_access(db, kb_id, user, "read")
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
    await _get_kb_with_access(db, kb_id, user, "read")
    hits = await search_knowledge_bases(db, [kb_id], body.query, top_k=body.top_k)
    return {"query": body.query, "results": hits}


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
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    kb, _ = await _get_kb_with_access(db, kb_id, user, "write")
    await db.delete(kb)
    await db.commit()
    return {"status": "ok"}
