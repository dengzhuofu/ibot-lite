"""File upload, text extraction, download, and cleanup routes."""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import get_verified_user
from app.models.auth import User
from app.models.base import epoch_now
from app.models.knowledge import FileRecord
from app.retrieval.loaders.parser import extract_text_from_bytes

router = APIRouter()


def _serialize_file(f: FileRecord) -> dict:
    return {
        "id": f.id,
        "filename": f.filename,
        "content_type": f.content_type,
        "size_bytes": f.size_bytes,
        "sha256": f.sha256,
        "has_text": bool(f.extracted_text),
        "text_length": len(f.extracted_text or ""),
        "meta": f.meta or {},
        "created_at": f.created_at,
    }


@router.get("/")
async def list_files(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(FileRecord)
    if user.role != "admin":
        stmt = stmt.where(FileRecord.user_id == user.id)
    rows = (await db.execute(stmt.order_by(FileRecord.created_at.desc()).limit(200))).scalars().all()
    return [_serialize_file(f) for f in rows]


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_file(
    file: UploadFile = File(...),
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    upload_root = Path(settings.upload_dir)
    upload_root.mkdir(parents=True, exist_ok=True)

    raw = await file.read()
    filename = file.filename or "unnamed"
    sha256 = hashlib.sha256(raw).hexdigest()
    file_id = str(uuid.uuid4())
    safe_suffix = Path(filename).suffix[:16]
    stored_path = upload_root / f"{file_id}{safe_suffix}"
    stored_path.write_bytes(raw)

    extracted = ""
    try:
        extracted = extract_text_from_bytes(filename, raw)
    except Exception:
        extracted = ""

    rec = FileRecord(
        id=file_id,
        user_id=user.id,
        filename=filename,
        content_type=file.content_type or "application/octet-stream",
        size_bytes=len(raw),
        storage_path=str(stored_path),
        sha256=sha256,
        extracted_text=extracted,
        meta={"ext": safe_suffix.lower()},
        created_at=epoch_now(),
    )
    db.add(rec)
    await db.commit()
    return _serialize_file(rec)


@router.get("/{file_id}/download")
async def download_file(
    file_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(FileRecord).where(FileRecord.id == file_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="File not found.")
    if user.role != "admin" and rec.user_id != user.id:
        raise HTTPException(status_code=403, detail="Access denied.")
    p = Path(rec.storage_path)
    if not p.is_file():
        raise HTTPException(status_code=404, detail="Stored file missing on disk.")
    return FileResponse(str(p), filename=rec.filename, media_type=rec.content_type)


@router.delete("/{file_id}")
async def delete_file(
    file_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(FileRecord).where(FileRecord.id == file_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="File not found.")
    if user.role != "admin" and rec.user_id != user.id:
        raise HTTPException(status_code=403, detail="Access denied.")
    try:
        Path(rec.storage_path).unlink(missing_ok=True)
    except Exception:
        pass
    await db.delete(rec)
    await db.commit()
    return {"status": "ok"}
