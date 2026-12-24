"""Native iBot Lite Tool SDK for inline Python tools.

Provides clean, async access to iBot Lite's own file storage, skills, and chat
attachments without any third-party framework coupling.
"""

from __future__ import annotations

import contextvars
import hashlib
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Awaitable, Callable

from sqlalchemy import func, select

from app.core.config import get_settings
from app.core.database import AsyncSessionLocal
from app.models.base import epoch_now
from app.models.chat import ChatMessage
from app.models.extensions import SkillRecord
from app.models.knowledge import FileRecord

_ToolEmitterFn = Callable[[dict[str, Any]], Awaitable[None]]
_active_emitter: contextvars.ContextVar[_ToolEmitterFn | None] = contextvars.ContextVar(
    "ibot_tool_active_emitter", default=None
)
_emitted_keys: contextvars.ContextVar[set[str] | None] = contextvars.ContextVar(
    "ibot_tool_emitted_keys", default=None
)


def _fmt_size(size_bytes: int | None) -> str:
    n = int(size_bytes or 0)
    if n <= 0:
        return ""
    if n < 1024:
        return f"{n} B"
    if n < 1024 * 1024:
        return f"{n / 1024:.1f} KB"
    return f"{n / (1024 * 1024):.2f} MB"


@contextmanager
def bind_tool_emitter(
    emitter: _ToolEmitterFn | None,
    *,
    already_seen_file_ids: set[str] | None = None,
):
    """Bind an async event emitter to the current task so SDK reads surface live status steps."""
    seen: set[str] = {f"file:{fid}" for fid in (already_seen_file_ids or set()) if fid}
    t_em = _active_emitter.set(emitter)
    t_seen = _emitted_keys.set(seen)
    try:
        yield
    finally:
        _active_emitter.reset(t_em)
        _emitted_keys.reset(t_seen)


async def _emit_sdk_status(
    *,
    dedupe_key: str,
    status_id: str,
    action: str,
    description: str,
    done: bool = True,
    file_id: str | None = None,
    filename: str | None = None,
    detail: str | None = None,
) -> None:
    emitter = _active_emitter.get()
    if emitter is None:
        return
    seen = _emitted_keys.get()
    if seen is not None:
        if dedupe_key in seen:
            return
        seen.add(dedupe_key)
    payload: dict[str, Any] = {
        "id": status_id,
        "action": action,
        "description": description,
        "done": done,
    }
    if file_id:
        payload["file_id"] = file_id
    if filename:
        payload["filename"] = filename
    if detail:
        payload["detail"] = detail
    try:
        await emitter({"type": "status", "data": payload})
    except Exception:
        pass


class _FileStore:
    """Native file repository & local storage helper for iBot Lite tools."""

    @staticmethod
    def _upload_root() -> Path:
        root = Path(get_settings().upload_dir)
        root.mkdir(parents=True, exist_ok=True)
        return root

    @classmethod
    def resolve_path(cls, rec_or_path: FileRecord | str | None) -> str:
        raw_path = rec_or_path.storage_path if isinstance(rec_or_path, FileRecord) else str(rec_or_path or "")
        if not raw_path:
            return ""
        p = Path(raw_path)
        if p.is_file():
            return str(p)
        candidate = cls._upload_root() / p.name
        return str(candidate) if candidate.is_file() else str(p)

    @staticmethod
    async def get_by_id(file_id: str) -> FileRecord | None:
        if not file_id:
            return None
        async with AsyncSessionLocal() as db:
            rec = (
                await db.execute(select(FileRecord).where(FileRecord.id == str(file_id)))
            ).scalar_one_or_none()
        if rec is not None:
            size_str = _fmt_size(rec.size_bytes)
            suffix = f"（{size_str}）" if size_str else ""
            await _emit_sdk_status(
                dedupe_key=f"file:{rec.id}",
                status_id=f"tool_file_{rec.id}",
                action="file_read",
                description=f"读取文件：{rec.filename}{suffix}",
                done=True,
                file_id=rec.id,
                filename=rec.filename,
                detail=size_str or None,
            )
        return rec

    @classmethod
    async def save_bytes(
        cls,
        user_id: str,
        filename: str,
        data: bytes,
        *,
        content_type: str = "application/octet-stream",
        meta: dict[str, Any] | None = None,
        file_id: str | None = None,
    ) -> FileRecord:
        fid = file_id or str(uuid.uuid4())
        safe_name = Path(filename or f"{fid}.bin").name
        lower_name = safe_name.lower()
        # Automatically populate cached <v> formula values on generated XLSX / ZIP-of-XLSX
        # so desktop Excel Protected View and web previews display every formula value immediately.
        if lower_name.endswith((".xlsx", ".xlsm")):
            try:
                from app.services.excel_eval import populate_xlsx_cached_values

                data = populate_xlsx_cached_values(data)
            except Exception:
                pass
        elif lower_name.endswith(".zip"):
            try:
                from app.services.excel_eval import populate_zip_xlsx_cached_values

                data = populate_zip_xlsx_cached_values(data)
            except Exception:
                pass

        dest = cls._upload_root() / f"{fid}_{safe_name}"
        dest.write_bytes(data)

        rec = FileRecord(
            id=fid,
            user_id=str(user_id),
            filename=safe_name,
            content_type=content_type[:128],
            size_bytes=len(data),
            storage_path=str(dest),
            sha256=hashlib.sha256(data).hexdigest(),
            extracted_text=None,
            meta=dict(meta or {}),
            created_at=epoch_now(),
        )
        async with AsyncSessionLocal() as db:
            db.add(rec)
            await db.commit()
            return rec


class _SkillStore:
    """Native skill repository for iBot Lite tools."""

    @staticmethod
    async def get_by_name(name: str) -> SkillRecord | None:
        key = (name or "").strip().lower()
        if not key:
            return None
        async with AsyncSessionLocal() as db:
            rec = (
                await db.execute(
                    select(SkillRecord).where(
                        (func.lower(SkillRecord.name) == key)
                        | (func.lower(SkillRecord.command) == key)
                    )
                )
            ).scalar_one_or_none()
        if rec is not None and rec.attachments:
            att_names = [
                Path(str(a.get("path") or "")).name
                for a in rec.attachments
                if isinstance(a, dict) and a.get("path")
            ]
            if att_names:
                preview = "、".join(att_names[:3]) + (f" 等 {len(att_names)} 个文件" if len(att_names) > 3 else "")
                await _emit_sdk_status(
                    dedupe_key=f"skill:{rec.id}",
                    status_id=f"tool_skill_{rec.id}",
                    action="skill_read",
                    description=f"加载技能资源：{rec.name}（{preview}）",
                    done=True,
                    filename=rec.name,
                    detail=preview,
                )
        return rec

    @staticmethod
    async def list_active() -> list[SkillRecord]:
        async with AsyncSessionLocal() as db:
            return list(
                (
                    await db.execute(select(SkillRecord).where(SkillRecord.is_active.is_(True)))
                )
                .scalars()
                .all()
            )


class _ChatStore:
    """Native chat message attachment helper for iBot Lite tools."""

    @staticmethod
    async def attach_files(
        chat_id: str | None,
        message_id: str | None,
        files: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        if not chat_id or not message_id or not files:
            return list(files or [])
        async with AsyncSessionLocal() as db:
            msg = (
                await db.execute(
                    select(ChatMessage).where(
                        ChatMessage.chat_id == str(chat_id),
                        ChatMessage.id == str(message_id),
                    )
                )
            ).scalar_one_or_none()
            if msg is None:
                return list(files)
            existing = list(msg.attachments or [])
            seen_ids = {str(x.get("id")) for x in existing if isinstance(x, dict) and x.get("id")}
            for f in files:
                if isinstance(f, dict):
                    fid = str(f.get("id") or "")
                    if not fid or fid not in seen_ids:
                        existing.append(f)
                        if fid:
                            seen_ids.add(fid)
            msg.attachments = existing
            msg.updated_at = epoch_now()
            await db.commit()
            return existing


FileStore = _FileStore()
SkillStore = _SkillStore()
ChatStore = _ChatStore()
