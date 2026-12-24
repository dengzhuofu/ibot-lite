"""Folders, conversations, message tree, streaming SSE completions, sharing, and search routes."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import re
import time
import uuid
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import get_user_group_ids, has_access
from app.core.database import AsyncSessionLocal, get_db
from app.core.security import get_verified_user
from app.models.auth import SystemConfig, User
from app.models.base import epoch_now
from app.models.chat import Chat, ChatMessage, Folder, SharedChat
from app.models.extensions import McpServer, ToolRecord
from app.models.knowledge import FileRecord
from app.services.chat_engine import (
    build_enriched_system_prompt,
    compact_conversation_messages,
    complete_once,
    generate_conversation_title,
    resolve_upstream_target,
    stream_openai_completion,
)
from app.services.mcp_client import invoke_mcp_tool
from app.services.python_runner import execute_python_tool
from app.services.tool_approval import (
    ApprovalAction,
    create_tool_approval,
    release_tool_approval,
    resolve_tool_approval,
)
from app.services.tool_sdk import FileStore, bind_tool_emitter
from app.services.usage_metering import record_model_usage_log

router = APIRouter()
log = logging.getLogger(__name__)

_GENERIC_GREETING_TITLES = {
    "",
    "new chat",
    "新对话",
    "untitled chat",
    "hi",
    "hello",
    "hey",
    "你好",
    "您好",
    "在吗",
    "继续",
    "测试",
    "test",
    "日常问候",
    "简单问候",
    "问候",
    "打招呼",
    "友好问候",
    "对话开场",
    "开场问候",
    "casual greeting",
    "greeting",
    "friendly greeting",
}


def _should_auto_generate_title(
    current_title: str,
    is_new_chat: bool,
    raw_msg_records: list[tuple[str, str, list[Any]]],
) -> bool:
    """Decide whether to auto-generate/refine a chat's title without overwriting manual renames."""
    if is_new_chat:
        return True

    norm_title = (current_title or "").strip()
    norm_lower = norm_title.lower()
    if norm_lower in ("", "new chat", "新对话", "untitled chat"):
        return True

    user_records = [r for r in raw_msg_records if r[0] == "user"]
    # Allow upgrading title on turn 2 if turn 1 was unsummarized (raw prompt/filename) or a pure greeting
    if len(user_records) == 2:
        if norm_lower in _GENERIC_GREETING_TITLES or norm_lower.startswith("casual greeting"):
            return True
        first_content, first_atts = user_records[0][1], user_records[0][2]
        first_lines = (first_content or "").strip().splitlines()
        raw_fallback = first_lines[0][:60].strip() if first_lines else ""
        if raw_fallback and norm_title == raw_fallback:
            return True
        for att in first_atts or []:
            if isinstance(att, dict):
                cand = str(att.get("filename") or att.get("name") or "").strip()[:60]
                if cand and norm_title == cand:
                    return True
    return False


def _fmt_file_size(size_bytes: int | None) -> str:
    n = int(size_bytes or 0)
    if n <= 0:
        return ""
    if n < 1024:
        return f"{n} B"
    if n < 1024 * 1024:
        return f"{n / 1024:.1f} KB"
    return f"{n / (1024 * 1024):.2f} MB"


def _inspect_file_brief(
    frec: FileRecord | None,
    fname: str,
    size_b: int,
    ctype: str,
) -> str:
    """Fast, non-blocking metadata inspection for live status display (Excel sheets, ZIP count, extracted chars)."""
    parts: list[str] = []
    sz = _fmt_file_size(size_b)
    if sz:
        parts.append(sz)

    ext = Path(fname or "").suffix.lower()
    local_path = FileStore.resolve_path(frec) if frec is not None else ""

    if ext in (".xlsx", ".xlsm") and local_path and Path(local_path).is_file():
        try:
            with zipfile.ZipFile(local_path, "r") as zf:
                if "xl/workbook.xml" in zf.namelist():
                    root = ET.fromstring(zf.read("xl/workbook.xml"))
                    sheets = [
                        el.attrib.get("name", "")
                        for el in root.iter()
                        if el.tag.endswith("}sheet") or el.tag == "sheet"
                    ]
                    sheets = [s for s in sheets if s]
                    if sheets:
                        preview = "、".join(sheets[:3])
                        tail = " 等" if len(sheets) > 3 else ""
                        parts.append(f"{len(sheets)} 个工作表：{preview}{tail}")
        except Exception:
            pass
    elif ext in (".zip", ".skill") and local_path and Path(local_path).is_file():
        try:
            with zipfile.ZipFile(local_path, "r") as zf:
                entries = [
                    info.filename
                    for info in zf.infolist()
                    if not info.is_dir() and not info.filename.startswith("__MACOSX/")
                ]
                if entries:
                    parts.append(f"含 {len(entries)} 个文件")
        except Exception:
            pass
    elif frec is not None and frec.extracted_text and frec.extracted_text.strip():
        char_len = len(frec.extracted_text.strip())
        parts.append(f"提取 {char_len:,} 字符")
    elif ctype.startswith("image/") or ext in (".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"):
        parts.append("图片")

    return "，".join(parts)


class FolderPayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    parent_id: str | None = None
    description: str = ""
    is_expanded: bool = True


class FolderUpdatePayload(BaseModel):
    name: str | None = None
    description: str | None = None
    is_expanded: bool | None = None


class ChatCreatePayload(BaseModel):
    title: str = "New Chat"
    model_id: str | None = None
    folder_id: str | None = None


class ChatUpdatePayload(BaseModel):
    title: str | None = None
    folder_id: str | None = None
    pinned: bool | None = None
    archived: bool | None = None
    tags: list[str] | None = None
    model_id: str | None = None


class CompletionRequest(BaseModel):
    chat_id: str | None = None
    model_id: str = "default"
    prompt: str = ""
    parent_id: str | None = None
    temporary: bool = False
    web_search: bool = False
    web_search_engine: str | None = None
    knowledge_ids: list[str] = Field(default_factory=list)
    skill_ids: list[str] = Field(default_factory=list)
    tool_ids: list[str] = Field(default_factory=list)
    mcp_server_ids: list[str] = Field(default_factory=list)
    attachments: list[dict[str, Any]] = Field(default_factory=list)
    params: dict[str, Any] = Field(default_factory=dict)
    history_messages: list[dict[str, Any]] = Field(default_factory=list)


class FeedbackPayload(BaseModel):
    feedback: int | None = None  # 1 | -1 | None


def _serialize_chat(c: Chat) -> dict:
    return {
        "id": c.id,
        "title": c.title,
        "model_id": c.model_id,
        "folder_id": c.folder_id,
        "pinned": c.pinned,
        "archived": c.archived,
        "tags": c.tags or [],
        "share_id": c.share_id,
        "created_at": c.created_at,
        "updated_at": c.updated_at,
    }


def _serialize_msg(m: ChatMessage) -> dict:
    return {
        "id": m.id,
        "chat_id": m.chat_id,
        "parent_id": m.parent_id,
        "role": m.role,
        "content": m.content,
        "reasoning": m.reasoning,
        "model_id": m.model_id,
        "attachments": m.attachments or [],
        "tool_calls": m.tool_calls or [],
        "status_history": m.status_history or [],
        "sources": m.sources or [],
        "usage": m.usage or {},
        "feedback": m.feedback,
        "done": m.done,
        "created_at": m.created_at,
        "updated_at": m.updated_at,
    }


# ---------------------------------------------------------------------------
# Folders
# ---------------------------------------------------------------------------


@router.get("/folders")
async def list_folders(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(Folder).where(Folder.user_id == user.id).order_by(Folder.name.asc())
        )
    ).scalars().all()
    return [
        {
            "id": f.id,
            "name": f.name,
            "parent_id": f.parent_id,
            "description": f.description,
            "is_expanded": f.is_expanded,
            "created_at": f.created_at,
        }
        for f in rows
    ]


@router.post("/folders", status_code=status.HTTP_201_CREATED)
async def create_folder(
    body: FolderPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    f = Folder(
        user_id=user.id,
        name=body.name.strip(),
        parent_id=body.parent_id,
        description=body.description,
        is_expanded=body.is_expanded,
        created_at=now,
        updated_at=now,
    )
    db.add(f)
    await db.commit()
    return {"id": f.id, "name": f.name, "parent_id": f.parent_id, "is_expanded": f.is_expanded}


@router.patch("/folders/{folder_id}")
async def update_folder(
    folder_id: str,
    body: FolderUpdatePayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    f = (
        await db.execute(select(Folder).where(Folder.id == folder_id, Folder.user_id == user.id))
    ).scalar_one_or_none()
    if f is None:
        raise HTTPException(status_code=404, detail="Folder not found.")
    if body.name is not None and body.name.strip():
        f.name = body.name.strip()
    if body.description is not None:
        f.description = body.description
    if body.is_expanded is not None:
        f.is_expanded = body.is_expanded
    f.updated_at = epoch_now()
    await db.commit()
    return {"id": f.id, "name": f.name, "parent_id": f.parent_id, "is_expanded": f.is_expanded}


@router.delete("/folders/{folder_id}")
async def delete_folder(
    folder_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    f = (
        await db.execute(select(Folder).where(Folder.id == folder_id, Folder.user_id == user.id))
    ).scalar_one_or_none()
    if f is None:
        raise HTTPException(status_code=404, detail="Folder not found.")
    await db.delete(f)
    await db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Chats CRUD, Search & Share
# ---------------------------------------------------------------------------


class ToolApprovalResolvePayload(BaseModel):
    action: ApprovalAction


@router.post("/tool-approvals/{approval_id}")
async def resolve_chat_tool_approval(
    approval_id: str,
    body: ToolApprovalResolvePayload,
    user: User = Depends(get_verified_user),
):
    pending, err = resolve_tool_approval(approval_id, user_id=user.id, action=body.action)
    if err == "not_found":
        raise HTTPException(status_code=404, detail="Pending tool approval not found or expired.")
    if err == "forbidden":
        raise HTTPException(status_code=403, detail="Not authorized to resolve this tool approval.")
    if err == "already_resolved":
        raise HTTPException(status_code=409, detail="Tool approval has already been resolved.")
    log.info(
        "tool_approval_resolved approval_id=%s tool=%s user_id=%s action=%s",
        approval_id,
        pending.tool_name if pending else "",
        user.id,
        body.action,
    )
    return {
        "status": "ok",
        "approval_id": approval_id,
        "action": body.action,
    }


@router.get("/")
async def list_chats(
    q: str = Query(default="", max_length=120),
    archived: bool = False,
    limit: int = Query(default=80, ge=1, le=200),
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Chat).where(Chat.user_id == user.id, Chat.archived.is_(archived))
    if q.strip():
        like = f"%{q.strip()}%"
        msg_chat_ids = select(ChatMessage.chat_id).where(ChatMessage.content.ilike(like))
        stmt = stmt.where(or_(Chat.title.ilike(like), Chat.id.in_(msg_chat_ids)))
    stmt = stmt.order_by(desc(Chat.pinned), desc(Chat.updated_at)).limit(limit)
    rows = (await db.execute(stmt)).scalars().all()
    return [_serialize_chat(c) for c in rows]


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_chat(
    body: ChatCreatePayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    c = Chat(
        user_id=user.id,
        title=body.title.strip() or "New Chat",
        model_id=body.model_id,
        folder_id=body.folder_id,
        created_at=now,
        updated_at=now,
    )
    db.add(c)
    await db.commit()
    return _serialize_chat(c)


@router.get("/export")
async def export_user_chats(
    archived: bool | None = None,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Export all (or archived-only) chats with full messages for the current user."""
    stmt = select(Chat).where(Chat.user_id == user.id)
    if archived is not None:
        stmt = stmt.where(Chat.archived.is_(archived))
    chats = (await db.execute(stmt.order_by(desc(Chat.updated_at)))).scalars().all()
    if not chats:
        return []
    chat_ids = [c.id for c in chats]
    all_msgs = (
        await db.execute(
            select(ChatMessage)
            .where(ChatMessage.chat_id.in_(chat_ids))
            .order_by(ChatMessage.created_at.asc())
        )
    ).scalars().all()
    by_chat: dict[str, list[dict]] = {}
    for m in all_msgs:
        by_chat.setdefault(m.chat_id, []).append(_serialize_msg(m))
    return [{**_serialize_chat(c), "messages": by_chat.get(c.id, [])} for c in chats]


class ChatImportPayload(BaseModel):
    chats: list[dict[str, Any]] = Field(default_factory=list)


@router.post("/import")
async def import_user_chats(
    body: ChatImportPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Import exported chats JSON into the current user's history."""
    now = epoch_now()
    imported = 0
    for item in body.chats[:500]:
        if not isinstance(item, dict):
            continue
        chat_obj = item.get("chat") if isinstance(item.get("chat"), dict) else item
        title = str(item.get("title") or chat_obj.get("title") or "Imported Chat")[:255]
        model_id = chat_obj.get("model_id") or (
            (chat_obj.get("models") or [None])[0] if isinstance(chat_obj.get("models"), list) else None
        )
        c = Chat(
            user_id=user.id,
            title=title,
            model_id=str(model_id) if model_id else None,
            pinned=bool(item.get("pinned", False)),
            archived=bool(item.get("archived", False)),
            tags=item.get("tags") if isinstance(item.get("tags"), list) else [],
            created_at=int(item.get("created_at") or now),
            updated_at=int(item.get("updated_at") or now),
        )
        db.add(c)
        await db.flush()

        raw_msgs = item.get("messages") or chat_obj.get("messages") or []
        if isinstance(raw_msgs, dict):
            raw_msgs = list(raw_msgs.values())
        prev_id: str | None = None
        for m in raw_msgs:
            if not isinstance(m, dict):
                continue
            role = str(m.get("role") or "user")
            content = str(m.get("content") or "")
            if not content and role not in ("user", "assistant"):
                continue
            msg = ChatMessage(
                chat_id=c.id,
                parent_id=prev_id,
                role=role if role in ("user", "assistant", "system") else "user",
                content=content,
                reasoning=m.get("reasoning"),
                model_id=m.get("model_id") or m.get("model") or c.model_id,
                usage=m.get("usage") if isinstance(m.get("usage"), dict) else {},
                done=True,
                created_at=int(m.get("created_at") or m.get("timestamp") or now),
                updated_at=int(m.get("updated_at") or now),
            )
            db.add(msg)
            await db.flush()
            prev_id = msg.id
        imported += 1

    await db.commit()
    return {"status": "ok", "imported": imported}


@router.post("/archive-all")
async def archive_all_chats(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(select(Chat).where(Chat.user_id == user.id, Chat.archived.is_(False)))
    ).scalars().all()
    now = epoch_now()
    for c in rows:
        c.archived = True
        c.updated_at = now
    await db.commit()
    return {"status": "ok", "count": len(rows)}


@router.post("/unarchive-all")
async def unarchive_all_chats(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(select(Chat).where(Chat.user_id == user.id, Chat.archived.is_(True)))
    ).scalars().all()
    now = epoch_now()
    for c in rows:
        c.archived = False
        c.updated_at = now
    await db.commit()
    return {"status": "ok", "count": len(rows)}


@router.delete("/all")
async def delete_all_user_chats(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(Chat).where(Chat.user_id == user.id))).scalars().all()
    count = len(rows)
    for c in rows:
        await db.delete(c)
    await db.commit()
    return {"status": "ok", "deleted": count}


@router.get("/shared")
async def list_shared_chats(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(SharedChat)
            .where(SharedChat.user_id == user.id)
            .order_by(desc(SharedChat.created_at))
        )
    ).scalars().all()
    return [
        {
            "id": s.id,
            "chat_id": s.chat_id,
            "title": s.title,
            "url": f"/s/{s.id}",
            "message_count": len(s.snapshot or []),
            "created_at": s.created_at,
        }
        for s in rows
    ]


@router.delete("/shared/{share_id}")
async def delete_shared_chat(
    share_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (
        await db.execute(
            select(SharedChat).where(SharedChat.id == share_id, SharedChat.user_id == user.id)
        )
    ).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Shared link not found.")
    chat = (
        await db.execute(select(Chat).where(Chat.id == rec.chat_id, Chat.user_id == user.id))
    ).scalar_one_or_none()
    if chat is not None and chat.share_id == rec.id:
        chat.share_id = None
    await db.delete(rec)
    await db.commit()
    return {"status": "ok"}


@router.get("/shared/{share_id}")
async def get_shared_chat(share_id: str, db: AsyncSession = Depends(get_db)):
    rec = (await db.execute(select(SharedChat).where(SharedChat.id == share_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Shared conversation not found.")
    return {
        "id": rec.id,
        "title": rec.title,
        "messages": rec.snapshot,
        "created_at": rec.created_at,
    }


@router.post("/regenerate-titles")
async def regenerate_all_chat_titles(
    limit: int = Query(default=40, ge=1, le=100),
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Batch-generate concise inductive titles for the user's non-archived conversations."""
    chats = (
        await db.execute(
            select(Chat)
            .where(Chat.user_id == user.id, Chat.archived.is_(False))
            .order_by(desc(Chat.updated_at))
            .limit(limit)
        )
    ).scalars().all()
    if not chats:
        return {"updated": 0, "chats": []}

    chat_ids = [c.id for c in chats]
    all_msgs = (
        await db.execute(
            select(ChatMessage)
            .where(ChatMessage.chat_id.in_(chat_ids))
            .order_by(ChatMessage.created_at.asc())
        )
    ).scalars().all()
    msgs_by_chat: dict[str, list[dict[str, Any]]] = {}
    for m in all_msgs:
        msgs_by_chat.setdefault(m.chat_id, []).append(
            {
                "role": m.role,
                "content": m.content or "",
                "attachments": list(m.attachments or []),
            }
        )

    sem = asyncio.Semaphore(4)

    async def _summarize_one(c_id: str, model_id: str, title_msgs: list[dict[str, Any]]) -> tuple[str, str | None]:
        if not title_msgs:
            return c_id, None
        async with sem:
            async with AsyncSessionLocal() as worker_db:
                new_title = await generate_conversation_title(
                    worker_db,
                    model_id or "default",
                    title_msgs,
                    respect_setting=False,
                )
                return c_id, new_title

    results = await asyncio.gather(
        *[_summarize_one(c.id, c.model_id or "default", msgs_by_chat.get(c.id, [])) for c in chats],
        return_exceptions=True,
    )

    chat_map = {c.id: c for c in chats}
    updated_chats: list[dict[str, Any]] = []
    for res in results:
        if isinstance(res, Exception):
            continue
        c_id, new_title = res
        c_obj = chat_map.get(c_id)
        if c_obj is not None and new_title and new_title != c_obj.title:
            c_obj.title = new_title
            updated_chats.append(_serialize_chat(c_obj))

    if updated_chats:
        await db.commit()
    return {"updated": len(updated_chats), "chats": updated_chats}


@router.get("/{chat_id}")
async def get_chat_detail(
    chat_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    chat = (
        await db.execute(select(Chat).where(Chat.id == chat_id, Chat.user_id == user.id))
    ).scalar_one_or_none()
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    msgs = (
        await db.execute(
            select(ChatMessage)
            .where(ChatMessage.chat_id == chat_id)
            .order_by(ChatMessage.created_at.asc())
        )
    ).scalars().all()
    return {
        **_serialize_chat(chat),
        "messages": [_serialize_msg(m) for m in msgs],
    }


@router.patch("/{chat_id}")
async def update_chat(
    chat_id: str,
    body: ChatUpdatePayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    chat = (
        await db.execute(select(Chat).where(Chat.id == chat_id, Chat.user_id == user.id))
    ).scalar_one_or_none()
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    if body.title is not None:
        chat.title = body.title.strip() or chat.title
    if "folder_id" in body.model_fields_set:
        chat.folder_id = body.folder_id or None
    if body.pinned is not None:
        chat.pinned = body.pinned
    if body.archived is not None:
        chat.archived = body.archived
    if body.tags is not None:
        chat.tags = body.tags
    if body.model_id is not None:
        chat.model_id = body.model_id
    chat.updated_at = epoch_now()
    await db.commit()
    return _serialize_chat(chat)


@router.post("/{chat_id}/generate-title")
async def generate_single_chat_title(
    chat_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Generate and persist a concise inductive summary title for a single chat."""
    chat = (
        await db.execute(select(Chat).where(Chat.id == chat_id, Chat.user_id == user.id))
    ).scalar_one_or_none()
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    msgs = (
        await db.execute(
            select(ChatMessage)
            .where(ChatMessage.chat_id == chat_id)
            .order_by(ChatMessage.created_at.asc())
        )
    ).scalars().all()
    if not msgs:
        return _serialize_chat(chat)

    title_msgs = [
        {
            "role": m.role,
            "content": m.content or "",
            "attachments": list(m.attachments or []),
        }
        for m in msgs
    ]
    new_title = await generate_conversation_title(
        db,
        chat.model_id or "default",
        title_msgs,
        respect_setting=False,
    )
    if not new_title:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to generate title from upstream model.",
        )
    chat.title = new_title
    await db.commit()
    return _serialize_chat(chat)


@router.post("/{chat_id}/clone", status_code=status.HTTP_201_CREATED)
async def clone_chat(
    chat_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    orig = (
        await db.execute(select(Chat).where(Chat.id == chat_id, Chat.user_id == user.id))
    ).scalar_one_or_none()
    if orig is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    msgs = (
        await db.execute(
            select(ChatMessage)
            .where(ChatMessage.chat_id == chat_id)
            .order_by(ChatMessage.created_at.asc())
        )
    ).scalars().all()
    now = epoch_now()
    cloned = Chat(
        user_id=user.id,
        title=f"{orig.title} (Copy)",
        model_id=orig.model_id,
        folder_id=orig.folder_id,
        pinned=False,
        archived=False,
        tags=list(orig.tags or []),
        created_at=now,
        updated_at=now,
    )
    db.add(cloned)
    await db.flush()
    id_map: dict[str, str] = {}
    for m in msgs:
        id_map[m.id] = str(uuid.uuid4())
    for m in msgs:
        db.add(
            ChatMessage(
                id=id_map[m.id],
                chat_id=cloned.id,
                parent_id=id_map.get(m.parent_id) if m.parent_id else None,
                role=m.role,
                content=m.content,
                reasoning=m.reasoning,
                model_id=m.model_id,
                attachments=list(m.attachments or []),
                tool_calls=list(m.tool_calls or []),
                status_history=list(m.status_history or []),
                sources=list(m.sources or []),
                usage=dict(m.usage or {}),
                done=m.done,
                created_at=m.created_at,
                updated_at=now,
            )
        )
    await db.commit()
    return _serialize_chat(cloned)


@router.post("/{chat_id}/share")
async def share_chat(
    chat_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    chat = (
        await db.execute(select(Chat).where(Chat.id == chat_id, Chat.user_id == user.id))
    ).scalar_one_or_none()
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    msgs = (
        await db.execute(
            select(ChatMessage)
            .where(ChatMessage.chat_id == chat_id)
            .order_by(ChatMessage.created_at.asc())
        )
    ).scalars().all()
    share = SharedChat(
        id=str(uuid.uuid4())[:12],
        chat_id=chat.id,
        user_id=user.id,
        title=chat.title,
        snapshot=[_serialize_msg(m) for m in msgs],
        created_at=epoch_now(),
    )
    chat.share_id = share.id
    db.add(share)
    await db.commit()
    return {"share_id": share.id, "url": f"/s/{share.id}"}


@router.post("/{chat_id}/messages/{message_id}/feedback")
async def set_message_feedback(
    chat_id: str,
    message_id: str,
    body: FeedbackPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    chat = (
        await db.execute(select(Chat).where(Chat.id == chat_id, Chat.user_id == user.id))
    ).scalar_one_or_none()
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    msg = (
        await db.execute(
            select(ChatMessage).where(ChatMessage.id == message_id, ChatMessage.chat_id == chat_id)
        )
    ).scalar_one_or_none()
    if msg is None:
        raise HTTPException(status_code=404, detail="Message not found.")
    msg.feedback = body.feedback
    await db.commit()
    return {"status": "ok", "feedback": msg.feedback}


@router.delete("/{chat_id}")
async def delete_chat(
    chat_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    chat = (
        await db.execute(select(Chat).where(Chat.id == chat_id, Chat.user_id == user.id))
    ).scalar_one_or_none()
    if chat is None:
        raise HTTPException(status_code=404, detail="Chat not found.")
    await db.delete(chat)
    await db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Streaming Chat Completions (SSE)
# ---------------------------------------------------------------------------


@router.post("/completions")
async def stream_chat_completion(
    body: CompletionRequest,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    if not body.prompt.strip() and not body.attachments:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Prompt text or at least one attachment is required.",
        )

    first_att_name = ""
    for att in body.attachments or []:
        if isinstance(att, dict):
            cand = str(att.get("filename") or att.get("name") or "").strip()
            if cand:
                first_att_name = cand
                break
    effective_query = body.prompt.strip() or (f"Process uploaded file: {first_att_name}" if first_att_name else "Uploaded file")

    now = epoch_now()
    chat: Chat | None = None
    is_new_chat = False
    user_msg_id = str(uuid.uuid4())
    assistant_msg_id = str(uuid.uuid4())

    if not body.temporary:
        if body.chat_id:
            chat = (
                await db.execute(select(Chat).where(Chat.id == body.chat_id, Chat.user_id == user.id))
            ).scalar_one_or_none()
        if chat is None:
            is_new_chat = True
            prompt_lines = body.prompt.strip().splitlines()
            title = (prompt_lines[0][:60] if prompt_lines else (first_att_name[:60] or "New Chat"))
            chat = Chat(
                user_id=user.id,
                title=title,
                model_id=body.model_id,
                created_at=now,
                updated_at=now,
            )
            db.add(chat)
            await db.flush()

        user_msg = ChatMessage(
            id=user_msg_id,
            chat_id=chat.id,
            parent_id=body.parent_id,
            role="user",
            content=body.prompt,
            model_id=body.model_id,
            attachments=body.attachments,
            done=True,
            created_at=now,
            updated_at=now,
        )
        assistant_msg = ChatMessage(
            id=assistant_msg_id,
            chat_id=chat.id,
            parent_id=user_msg_id,
            role="assistant",
            content="",
            model_id=body.model_id,
            done=False,
            created_at=now + 1,
            updated_at=now + 1,
        )
        chat.updated_at = now + 1
        db.add(user_msg)
        db.add(assistant_msg)
        await db.commit()

    # Build conversation history & collect attached files for LLM context and Python tool __files__
    conv_messages: list[dict[str, Any]] = []
    chat_files: list[dict[str, Any]] = []
    seen_file_ids: set[str] = set()
    raw_msg_records: list[tuple[str, str, list[Any]]] = []

    if chat is not None:
        all_msgs = (
            await db.execute(
                select(ChatMessage)
                .where(ChatMessage.chat_id == chat.id, ChatMessage.id != assistant_msg_id)
                .order_by(ChatMessage.created_at.asc())
            )
        ).scalars().all()
        # Walk active ancestor chain from user_msg_id so branches stay clean
        by_id = {m.id: m for m in all_msgs}
        chain: list[ChatMessage] = []
        cursor: str | None = user_msg_id
        seen: set[str] = set()
        while cursor and cursor in by_id and cursor not in seen:
            seen.add(cursor)
            chain.append(by_id[cursor])
            cursor = by_id[cursor].parent_id
        chain.reverse()
        for m in chain:
            raw_msg_records.append((m.role, m.content or "", list(m.attachments or [])))
    else:
        for hm in body.history_messages:
            raw_msg_records.append(
                (hm.get("role", "user"), hm.get("content", ""), list(hm.get("attachments") or []))
            )
        raw_msg_records.append(("user", body.prompt, list(body.attachments or [])))

    # Batch-load FileRecords for all attachment IDs in conversation
    all_att_ids: list[str] = []
    for _role, _content, att_list in raw_msg_records:
        for att in att_list:
            if isinstance(att, dict):
                fid = str(att.get("id") or att.get("file_id") or "").strip()
                if fid and fid not in all_att_ids:
                    all_att_ids.append(fid)
    for att in body.attachments or []:
        if isinstance(att, dict):
            fid = str(att.get("id") or att.get("file_id") or "").strip()
            if fid and fid not in all_att_ids:
                all_att_ids.append(fid)

    file_rec_map: dict[str, FileRecord] = {}
    if all_att_ids:
        f_rows = (
            await db.execute(select(FileRecord).where(FileRecord.id.in_(all_att_ids)))
        ).scalars().all()
        file_rec_map = {fr.id: fr for fr in f_rows}

    def _normalize_attachment(att: dict[str, Any]) -> dict[str, Any]:
        fid = str(att.get("id") or att.get("file_id") or "").strip()
        frec = file_rec_map.get(fid) if fid else None
        fname = str(
            (frec.filename if frec else None)
            or att.get("filename")
            or att.get("name")
            or "file"
        )
        ctype = str(
            (frec.content_type if frec else None)
            or att.get("content_type")
            or "application/octet-stream"
        )
        size_b = int((frec.size_bytes if frec else None) or att.get("size_bytes") or att.get("size") or 0)
        return {
            **att,
            "id": fid,
            "file_id": fid,
            "name": fname,
            "filename": fname,
            "content_type": ctype,
            "size": size_b,
            "size_bytes": size_b,
            "url": f"/api/v1/files/{fid}/download" if fid else str(att.get("url") or ""),
        }

    def _collect_attachments(att_list: list[Any] | None) -> None:
        for att in att_list or []:
            if not isinstance(att, dict):
                continue
            norm = _normalize_attachment(att)
            fid = norm.get("id") or ""
            if fid and fid in seen_file_ids:
                continue
            if fid:
                seen_file_ids.add(fid)
            chat_files.append(norm)

    _RASTER_IMAGE_MIMES = {"image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"}
    _RASTER_IMAGE_EXT_TO_MIME = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
    }

    def _resolve_image_data_url(frec: FileRecord | None, fname: str, ctype: str) -> str | None:
        if frec is None or not frec.storage_path:
            return None
        mime = (ctype or "").split(";")[0].strip().lower()
        if mime not in _RASTER_IMAGE_MIMES:
            ext = Path(fname).suffix.lower()
            mime = _RASTER_IMAGE_EXT_TO_MIME.get(ext, "")
        if not mime:
            return None
        if mime == "image/jpg":
            mime = "image/jpeg"
        try:
            p = Path(frec.storage_path)
            if not p.is_file() or p.stat().st_size > 20 * 1024 * 1024:
                return None
            b64 = base64.b64encode(p.read_bytes()).decode("ascii")
            return f"data:{mime};base64,{b64}"
        except Exception:
            return None

    # Build conv_messages with explicit attachment metadata so the LLM sees real file_ids & filenames
    for role, content, att_list in raw_msg_records:
        msg_text = content
        image_parts: list[dict[str, Any]] = []
        if role == "user" and att_list:
            att_lines: list[str] = []
            for att in att_list:
                if not isinstance(att, dict):
                    continue
                norm = _normalize_attachment(att)
                fid = norm["id"]
                fname = norm["filename"]
                ctype = norm["content_type"]
                size_b = norm["size_bytes"]
                line = f"- {fname} (file_id: {fid}, type: {ctype}, size: {size_b} bytes)"
                frec = file_rec_map.get(fid) if fid else None
                img_data_url = _resolve_image_data_url(frec, fname, ctype)
                if img_data_url:
                    image_parts.append({"type": "image_url", "image_url": {"url": img_data_url}})
                elif frec and frec.extracted_text and not fname.lower().endswith((".xlsx", ".xlsm", ".xls")):
                    snippet = frec.extracted_text.strip()[:4000]
                    if snippet:
                        line += f"\n  Extracted text:\n{snippet}"
                att_lines.append(line)
            if att_lines:
                att_block = "[Attached Files]\n" + "\n".join(att_lines)
                msg_text = f"{att_block}\n\n{msg_text}" if msg_text.strip() else att_block
        if image_parts:
            conv_messages.append(
                {
                    "role": role,
                    "content": [{"type": "text", "text": msg_text}, *image_parts],
                }
            )
        else:
            conv_messages.append({"role": role, "content": msg_text})

    # Collect __files__ in chronological order (most recent last, matching tool reversed() lookup)
    for _role, _content, att_list in raw_msg_records:
        _collect_attachments(att_list)
    _collect_attachments(body.attachments)

    # Identify files attached directly in this turn for live file-read status display
    current_turn_files: list[dict[str, Any]] = []
    current_turn_file_ids: set[str] = set()
    for att in body.attachments or []:
        if not isinstance(att, dict):
            continue
        norm = _normalize_attachment(att)
        fid = norm.get("id") or ""
        if fid and fid in current_turn_file_ids:
            continue
        if fid:
            current_turn_file_ids.add(fid)
        current_turn_files.append(norm)

    custom_model, conn, upstream_model = await resolve_upstream_target(db, body.model_id)
    raw_kb_ids = list(dict.fromkeys((custom_model.knowledge_ids if custom_model else []) + body.knowledge_ids))
    user_group_ids = await get_user_group_ids(db, user.id)
    kb_ids: list[str] = []
    if raw_kb_ids:
        from app.models.knowledge import KnowledgeBase

        kb_rows = (
            await db.execute(select(KnowledgeBase).where(KnowledgeBase.id.in_(raw_kb_ids)))
        ).scalars().all()
        kb_by_id = {k.id: k for k in kb_rows}
        for kid in raw_kb_ids:
            kb_obj = kb_by_id.get(kid)
            if kb_obj and has_access(user, kb_obj.user_id, kb_obj.access_grants, user_group_ids, "read"):
                kb_ids.append(kid)
    # Pre-read scalar attributes so custom_model / user never trigger lazy loads inside event_stream
    _ = (
        custom_model.system_prompt if custom_model else None,
        list(custom_model.skill_ids or []) if custom_model else [],
        dict(user.settings or {}),
    )
    merged_params = {**(custom_model.params if custom_model else {}), **body.params}
    meter_model_id = (
        custom_model.id
        if custom_model is not None
        else (body.model_id if body.model_id and body.model_id.lower() != "default" else upstream_model)
    )
    meter_base_model_id = custom_model.base_model_id if custom_model is not None else None
    meter_source = "temporary" if body.temporary else "chat"
    chat_id_out = chat.id if chat else None
    chat_title_out = chat.title if chat else "Temporary Chat"
    user_id_str = user.id
    tool_user_ctx = {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "role": user.role,
    }

    # Read global tool approval policy once before entering stream
    iface_cfg_row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "interface_settings"))
    ).scalar_one_or_none()
    iface_cfg = iface_cfg_row.value if iface_cfg_row and isinstance(iface_cfg_row.value, dict) else {}
    global_tool_approval_enabled = bool(iface_cfg.get("enable_tool_permissions", False))

    # Resolve accessible Workspace Python Tools & MCP Servers
    merged_tool_ids = list(
        dict.fromkeys((custom_model.tool_ids if custom_model else []) + body.tool_ids)
    )
    merged_mcp_ids = list(
        dict.fromkeys((custom_model.mcp_server_ids if custom_model else []) + body.mcp_server_ids)
    )
    openai_tools: list[dict[str, Any]] = []
    tool_dispatch: dict[str, dict[str, Any]] = {}

    if merged_tool_ids or merged_mcp_ids:
        if merged_tool_ids:
            tool_rows = (
                await db.execute(
                    select(ToolRecord).where(
                        ToolRecord.id.in_(merged_tool_ids),
                        ToolRecord.is_active.is_(True),
                    )
                )
            ).scalars().all()
            for tr in tool_rows:
                if not has_access(user, tr.user_id, tr.access_grants, user_group_ids, "read"):
                    continue
                for spec in tr.specs or []:
                    method_name = str(spec.get("name") or "").strip()
                    if not method_name:
                        continue
                    safe_fn = re.sub(r"[^a-zA-Z0-9_-]", "_", f"tool_{tr.id[:6]}_{method_name}")[:64]
                    param_names = [str(p) for p in (spec.get("parameters") or [])]
                    required_names = [str(p) for p in (spec.get("required") or []) if p in param_names]
                    props = {p: {"type": "string"} for p in param_names}
                    openai_tools.append(
                        {
                            "type": "function",
                            "function": {
                                "name": safe_fn,
                                "description": (spec.get("description") or f"{tr.name}.{method_name}")[:512],
                                "parameters": {
                                    "type": "object",
                                    "properties": props,
                                    "required": required_names,
                                },
                            },
                        }
                    )
                    tool_dispatch[safe_fn] = {
                        "kind": "python",
                        "code": tr.code,
                        "method": method_name,
                        "valves": tr.valves or {},
                        "label": f"{tr.name}.{method_name}",
                        "require_approval": False,
                    }

        if merged_mcp_ids:
            mcp_rows = (
                await db.execute(
                    select(McpServer).where(
                        McpServer.id.in_(merged_mcp_ids),
                        McpServer.is_active.is_(True),
                    )
                )
            ).scalars().all()
            for srv in mcp_rows:
                if not has_access(user, srv.created_by, srv.access_grants, user_group_ids, "read"):
                    continue
                token_str = srv.auth_token or ""
                extra_headers = dict(srv.headers or {})
                if srv.auth_type == "none":
                    token_str = ""
                for mt in srv.cached_tools or []:
                    t_name = str(mt.get("name") or "").strip()
                    if not t_name:
                        continue
                    safe_fn = re.sub(r"[^a-zA-Z0-9_-]", "_", f"mcp_{srv.id[:6]}_{t_name}")[:64]
                    schema = mt.get("inputSchema") or mt.get("parameters") or {"type": "object", "properties": {}}
                    openai_tools.append(
                        {
                            "type": "function",
                            "function": {
                                "name": safe_fn,
                                "description": str(mt.get("description") or f"{srv.name}:{t_name}")[:512],
                                "parameters": schema,
                            },
                        }
                    )
                    tool_dispatch[safe_fn] = {
                        "kind": "mcp",
                        "url": srv.url,
                        "tool_name": t_name,
                        "server_name": srv.name,
                        "auth_token": token_str,
                        "headers": extra_headers,
                        "label": f"{srv.name}:{t_name}",
                        "require_approval": bool(srv.require_approval),
                    }

    def _est_tokens(text_val: str) -> int:
        if not text_val:
            return 0
        return max(1, int(len(text_val) / 3.2))

    tools_tokens_est = (
        _est_tokens(json.dumps(openai_tools, ensure_ascii=False)) if openai_tools else 0
    )
    def _resolve_context_window() -> int:
        # 1. Explicit model parameter override
        for k in ("num_ctx", "context_length", "max_context_tokens", "max_model_len"):
            v = merged_params.get(k)
            if isinstance(v, (int, float)) and v > 0:
                return int(v)
        # 2. Upstream /v1/models cached metadata (vLLM max_model_len, llama.cpp n_ctx_train, etc.)
        if conn and isinstance(conn.cached_models, list):
            targets = {str(upstream_model or "").strip(), str(body.model_id or "").strip()}
            for cm in conn.cached_models:
                if not isinstance(cm, dict):
                    continue
                if str(cm.get("id") or "").strip() in targets:
                    for k in ("context_length", "max_model_len", "context_window"):
                        v = cm.get(k)
                        if isinstance(v, (int, float)) and v > 0:
                            return int(v)
        # 3. Heuristic match by model family name
        name_l = f"{upstream_model or ''} {body.model_id or ''}".lower()
        if any(p in name_l for p in ("gemini-2", "gemini-1.5", "gpt-4.1", "1m", "minimax-text-01")):
            return 1048576
        if any(p in name_l for p in ("claude-3", "claude-4", "claude-sonnet", "claude-opus", "claude-haiku", "o1", "o3", "o4")):
            return 200000
        if any(p in name_l for p in ("qwen3", "qwen2.5", "qwen-plus", "qwen-max", "deepseek", "gpt-4o", "gpt-4-turbo", "gpt-5", "glm-4", "llama-3.1", "llama-3.2", "llama-3.3", "llama-4", "kimi", "128k")):
            return 131072
        if any(p in name_l for p in ("32k", "qwen2", "mixtral", "mistral", "gemma-2", "yi-")):
            return 32768
        if "gpt-3.5" in name_l or "16k" in name_l:
            return 16384
        return 131072

    context_window = _resolve_context_window()

    def _extract_cached_tokens(u: dict[str, Any]) -> int:
        if not isinstance(u, dict):
            return 0
        details = u.get("prompt_tokens_details")
        if isinstance(details, dict) and details.get("cached_tokens") is not None:
            return int(details.get("cached_tokens") or 0)
        for key in ("prompt_cache_hit_tokens", "cache_read_input_tokens", "cached_tokens"):
            if u.get(key) is not None:
                return int(u.get(key) or 0)
        return 0

    async def event_stream():
        def sse(data: dict) -> str:
            return f"data: {json.dumps(data, ensure_ascii=False)}\n\n"

        content_parts: list[str] = []
        reasoning_parts: list[str] = []
        recorded_tool_calls: list[dict[str, Any]] = []
        status_history: list[dict[str, Any]] = []
        generated_attachments: list[dict[str, Any]] = []
        sources: list[dict[str, Any]] = []

        def _upsert_status(st: dict[str, Any]) -> dict[str, Any]:
            sid = st.get("id")
            if sid:
                for i, existing in enumerate(status_history):
                    if existing.get("id") == sid:
                        status_history[i] = st
                        return st
            status_history.append(st)
            return st

        yield sse(
            {
                "type": "meta",
                "chat_id": chat_id_out,
                "title": chat_title_out,
                "user_message_id": user_msg_id,
                "assistant_message_id": assistant_msg_id,
                "compacted": False,
                "sources": [],
            }
        )

        # 1. Live file reading & lightweight structure/content inspection
        for f_idx, f_item in enumerate(current_turn_files[:6]):
            fid = str(f_item.get("id") or f"idx_{f_idx}")
            fname = str(f_item.get("filename") or f_item.get("name") or "file")
            size_b = int(f_item.get("size_bytes") or f_item.get("size") or 0)
            ctype = str(f_item.get("content_type") or "")
            st_id = f"file_read_{fid}"
            yield sse(
                {
                    "type": "status",
                    "status": _upsert_status(
                        {
                            "id": st_id,
                            "action": "file_read",
                            "description": f"正在读取并分析文件：{fname}...",
                            "file_id": fid if fid in file_rec_map else None,
                            "filename": fname,
                            "done": False,
                            "timestamp": epoch_now(),
                        }
                    ),
                }
            )
            frec = file_rec_map.get(fid)
            brief = await asyncio.to_thread(_inspect_file_brief, frec, fname, size_b, ctype)
            done_desc = f"已读取并分析文件：{fname}（{brief}）" if brief else f"已读取文件：{fname}"
            yield sse(
                {
                    "type": "status",
                    "status": _upsert_status(
                        {
                            "id": st_id,
                            "action": "file_read",
                            "description": done_desc,
                            "file_id": fid if fid in file_rec_map else None,
                            "filename": fname,
                            "detail": brief or None,
                            "done": True,
                            "timestamp": epoch_now(),
                        }
                    ),
                }
            )
        if len(current_turn_files) > 6:
            extra_n = len(current_turn_files) - 6
            yield sse(
                {
                    "type": "status",
                    "status": _upsert_status(
                        {
                            "id": "file_read_more",
                            "action": "file_read",
                            "description": f"已读取其余 {extra_n} 个附件文件",
                            "done": True,
                            "timestamp": epoch_now(),
                        }
                    ),
                }
            )

        rag_context = ""
        web_context = ""
        async with AsyncSessionLocal() as prep_db:
            # 2. Live Knowledge Base RAG retrieval
            if kb_ids:
                yield sse(
                    {
                        "type": "status",
                        "status": _upsert_status(
                            {
                                "id": "kb_search",
                                "action": "knowledge_search",
                                "description": f"正在检索知识库（{len(kb_ids)} 个）...",
                                "done": False,
                                "timestamp": epoch_now(),
                            }
                        ),
                    }
                )
                kb_hit_count = 0
                try:
                    from app.retrieval.service import search_knowledge_bases

                    hits = await search_knowledge_bases(
                        prep_db, kb_ids, effective_query, user_id=user_id_str
                    )
                    kb_hit_count = len(hits or [])
                    if hits:
                        rag_lines = []
                        for idx, h in enumerate(hits, start=1):
                            src_entry: dict[str, Any] = {
                                "type": "knowledge",
                                "index": idx,
                                "title": h.get("filename") or h.get("knowledge_name") or f"Doc #{idx}",
                                "snippet": h["content"][:220],
                                "score": round(float(h.get("score", 0.0)), 4),
                            }
                            if h.get("url"):
                                src_entry["url"] = h["url"]
                            if h.get("page") is not None:
                                src_entry["page"] = h["page"]
                            if h.get("external"):
                                src_entry["external"] = True
                                if h.get("provider"):
                                    src_entry["provider"] = h["provider"]
                                if h.get("knowledge_name"):
                                    src_entry["knowledge_name"] = h["knowledge_name"]
                            sources.append(src_entry)
                            src_label = h.get("filename") or h.get("knowledge_name") or "doc"
                            if h.get("page") is not None:
                                src_label = f"{src_label} p.{h['page']}"
                            rag_lines.append(f"[{idx}] ({src_label}): {h['content']}")
                        rag_context = "\n\n".join(rag_lines)
                except Exception:
                    pass
                yield sse(
                    {
                        "type": "status",
                        "status": _upsert_status(
                            {
                                "id": "kb_search",
                                "action": "knowledge_search",
                                "description": (
                                    f"知识库检索完成，命中 {kb_hit_count} 条相关片段"
                                    if kb_hit_count > 0
                                    else "知识库检索完成，未命中直接相关片段"
                                ),
                                "done": True,
                                "timestamp": epoch_now(),
                            }
                        ),
                    }
                )

            # 3. Live Web Search
            if body.web_search:
                yield sse(
                    {
                        "type": "status",
                        "status": _upsert_status(
                            {
                                "id": "web_search",
                                "action": "web_search",
                                "description": "正在联网搜索相关资料...",
                                "done": False,
                                "timestamp": epoch_now(),
                            }
                        ),
                    }
                )
                web_hit_count = 0
                try:
                    from app.retrieval.web_search.service import run_web_search

                    web_hits = await run_web_search(
                        prep_db, effective_query, engine_override=body.web_search_engine
                    )
                    web_hit_count = len(web_hits or [])
                    if web_hits:
                        web_lines = []
                        for idx, item in enumerate(web_hits, start=1):
                            sources.append(
                                {
                                    "type": "web",
                                    "index": idx,
                                    "title": item.get("title") or item.get("url"),
                                    "url": item.get("url"),
                                    "snippet": (item.get("snippet") or "")[:220],
                                }
                            )
                            web_lines.append(
                                f"[W{idx}] {item.get('title')} ({item.get('url')}): {item.get('snippet')}"
                            )
                        web_context = "\n\n".join(web_lines)
                except Exception:
                    pass
                yield sse(
                    {
                        "type": "status",
                        "status": _upsert_status(
                            {
                                "id": "web_search",
                                "action": "web_search",
                                "description": (
                                    f"联网搜索完成，获取 {web_hit_count} 条参考来源"
                                    if web_hit_count > 0
                                    else "联网搜索完成，未找到相关网页"
                                ),
                                "done": True,
                                "timestamp": epoch_now(),
                            }
                        ),
                    }
                )

            if sources:
                yield sse({"type": "sources", "sources": sources})

            sys_prompt = await build_enriched_system_prompt(
                prep_db,
                user=user,
                custom_model=custom_model,
                skill_ids=body.skill_ids,
                rag_context=rag_context,
                web_context=web_context,
                user_query=effective_query,
            )

        prepared_messages = (
            [{"role": "system", "content": sys_prompt}] + conv_messages
            if sys_prompt
            else list(conv_messages)
        )
        working_messages, _was_compacted = compact_conversation_messages(prepared_messages)
        def _message_text_for_est(msg: dict[str, Any]) -> str:
            c = msg.get("content", "")
            if isinstance(c, list):
                return "\n".join(
                    str(part.get("text", ""))
                    for part in c
                    if isinstance(part, dict) and part.get("type") == "text"
                )
            return str(c)

        system_tokens_est = sum(
            _est_tokens(_message_text_for_est(m))
            for m in working_messages
            if m.get("role") == "system"
        )
        messages_tokens_est = sum(
            _est_tokens(_message_text_for_est(m))
            for m in working_messages
            if m.get("role") != "system"
        )

        total_prompt_tokens = 0
        total_cached_tokens = 0
        total_completion_tokens = 0
        last_step_prompt_tokens = 0
        last_step_completion_tokens = 0
        total_model_ms = 0.0
        total_tool_ms = 0.0
        total_gen_sec = 0.0
        ttft_samples: list[float] = []
        steps_count = 0
        max_steps = 6
        turn_auto_approved = False

        for _step in range(max_steps):
            steps_count += 1
            step_start = time.perf_counter()
            first_tok_ts: float | None = None
            step_usage: dict[str, Any] = {}
            step_content_parts: list[str] = []
            step_reasoning_parts: list[str] = []
            think_id = f"think_step_{steps_count}"
            think_started_at: float | None = None
            think_closed = False
            pending_calls: dict[int, dict[str, str]] = {}
            had_error = False

            def _close_step_thinking() -> dict[str, Any] | None:
                nonlocal think_closed
                if think_started_at is None or think_closed:
                    return None
                think_closed = True
                dur_ms = round((time.perf_counter() - think_started_at) * 1000.0, 1)
                return _upsert_status(
                    {
                        "id": think_id,
                        "action": "thinking",
                        "step": steps_count,
                        "description": "思考过程",
                        "content": "".join(step_reasoning_parts),
                        "duration_ms": dur_ms,
                        "done": True,
                        "timestamp": epoch_now(),
                    }
                )

            async for ev in stream_openai_completion(
                conn=conn,
                upstream_model=upstream_model,
                messages=working_messages,
                params=merged_params,
                tools=openai_tools or None,
            ):
                if ev["type"] == "delta":
                    if first_tok_ts is None:
                        first_tok_ts = time.perf_counter()
                    closed_th = _close_step_thinking()
                    if closed_th is not None:
                        yield sse({"type": "status", "status": closed_th})
                    step_content_parts.append(ev["content"])
                    content_parts.append(ev["content"])
                    yield sse(ev)
                elif ev["type"] == "reasoning":
                    if first_tok_ts is None:
                        first_tok_ts = time.perf_counter()
                    if think_started_at is None:
                        think_started_at = time.perf_counter()
                        yield sse(
                            {
                                "type": "status",
                                "status": _upsert_status(
                                    {
                                        "id": think_id,
                                        "action": "thinking",
                                        "step": steps_count,
                                        "description": "思考过程",
                                        "content": "",
                                        "done": False,
                                        "timestamp": epoch_now(),
                                    }
                                ),
                            }
                        )
                    step_reasoning_parts.append(ev["content"])
                    reasoning_parts.append(ev["content"])
                    for existing in status_history:
                        if existing.get("id") == think_id:
                            existing["content"] = "".join(step_reasoning_parts)
                            break
                    yield sse(
                        {
                            "type": "reasoning",
                            "content": ev["content"],
                            "id": think_id,
                            "step": steps_count,
                        }
                    )
                elif ev["type"] == "tool_calls":
                    if first_tok_ts is None:
                        first_tok_ts = time.perf_counter()
                    closed_th = _close_step_thinking()
                    if closed_th is not None:
                        yield sse({"type": "status", "status": closed_th})
                    for tc in ev.get("tool_calls") or []:
                        idx = int(tc.get("index", 0))
                        entry = pending_calls.setdefault(
                            idx, {"id": tc.get("id") or f"call_{steps_count}_{idx}", "name": "", "arguments": ""}
                        )
                        if tc.get("id"):
                            entry["id"] = tc["id"]
                        fn = tc.get("function") or {}
                        if fn.get("name"):
                            entry["name"] += fn["name"]
                        if fn.get("arguments"):
                            entry["arguments"] += fn["arguments"]
                elif ev["type"] == "usage":
                    step_usage = ev["usage"] or {}
                elif ev["type"] == "error":
                    closed_th = _close_step_thinking()
                    if closed_th is not None:
                        yield sse({"type": "status", "status": closed_th})
                    had_error = True
                    content_parts.append(f"\n\n> Error: {ev['message']}")
                    yield sse(ev)
                elif ev["type"] == "done":
                    break

            closed_th = _close_step_thinking()
            if closed_th is not None:
                yield sse({"type": "status", "status": closed_th})

            step_end = time.perf_counter()
            step_elapsed_ms = (step_end - step_start) * 1000.0
            total_model_ms += step_elapsed_ms
            if first_tok_ts is not None:
                ttft_samples.append((first_tok_ts - step_start) * 1000.0)
                total_gen_sec += max(0.05, step_end - first_tok_ts)
            else:
                total_gen_sec += max(0.05, step_elapsed_ms / 1000.0)

            p_tok = int(step_usage.get("prompt_tokens") or 0)
            c_tok = int(step_usage.get("completion_tokens") or 0)
            cached_tok = _extract_cached_tokens(step_usage)
            if p_tok == 0 and steps_count == 1:
                p_tok = system_tokens_est + tools_tokens_est + messages_tokens_est
            if c_tok == 0 and step_content_parts:
                c_tok = _est_tokens("".join(step_content_parts))
            total_prompt_tokens += p_tok
            total_cached_tokens += min(cached_tok, p_tok)
            total_completion_tokens += c_tok
            last_step_prompt_tokens = p_tok
            last_step_completion_tokens = c_tok

            if had_error or not pending_calls or not tool_dispatch:
                break

            # Execute requested tool calls and continue the loop
            ordered_calls = [pending_calls[k] for k in sorted(pending_calls.keys())]
            working_messages.append(
                {
                    "role": "assistant",
                    "content": "".join(step_content_parts) or None,
                    "tool_calls": [
                        {
                            "id": c["id"],
                            "type": "function",
                            "function": {"name": c["name"], "arguments": c["arguments"] or "{}"},
                        }
                        for c in ordered_calls
                    ],
                }
            )

            for c in ordered_calls:
                spec = tool_dispatch.get(c["name"])
                t0 = time.perf_counter()
                try:
                    args = json.loads(c["arguments"]) if c["arguments"] else {}
                    if not isinstance(args, dict):
                        args = {}
                except Exception:
                    args = {}

                display_name = (
                    spec["method"]
                    if spec and spec.get("kind") == "python"
                    else (spec["tool_name"] if spec and spec.get("tool_name") else c["name"])
                )
                display_label = spec["label"] if spec else c["name"]
                tool_kind = spec.get("kind", "mcp") if spec else "mcp"

                # Anchor tool_call in chronological timeline
                tc_status_id = f"tc_{c['id']}"

                # Human-in-the-loop approval gate (triggered by MCP require_approval OR global enable_tool_permissions)
                needs_approval = bool(
                    spec is not None
                    and not turn_auto_approved
                    and (spec.get("require_approval") or global_tool_approval_enabled)
                )
                approval_rejected = False
                approval_timeout = False

                if needs_approval:
                    pending_apr = create_tool_approval(
                        user_id=user_id_str,
                        chat_id=chat_id_out,
                        tool_name=display_name,
                        label=display_label,
                        kind=tool_kind,
                        arguments=args,
                    )
                    try:
                        yield sse(
                            {
                                "type": "status",
                                "status": _upsert_status(
                                    {
                                        "id": tc_status_id,
                                        "action": "tool_call",
                                        "tool_call_id": c["id"],
                                        "step": steps_count,
                                        "description": display_name,
                                        "done": False,
                                        "timestamp": epoch_now(),
                                    }
                                ),
                            }
                        )
                        yield sse(
                            {
                                "type": "tool_call",
                                "tool_call": {
                                    "id": c["id"],
                                    "name": display_name,
                                    "label": display_label,
                                    "kind": tool_kind,
                                    "arguments": args,
                                    "status": "requires_approval",
                                    "approval_id": pending_apr.approval_id,
                                },
                            }
                        )

                        # Wait for user decision while emitting SSE keepalives every 15s (up to 180s)
                        deadline = time.monotonic() + 180.0
                        decision = "timeout"
                        while True:
                            remaining = deadline - time.monotonic()
                            if remaining <= 0:
                                break
                            try:
                                await asyncio.wait_for(
                                    pending_apr.event.wait(),
                                    timeout=min(15.0, remaining),
                                )
                                decision = pending_apr.decision or "reject"
                                break
                            except asyncio.TimeoutError:
                                yield ": approval-keepalive\n\n"
                    finally:
                        release_tool_approval(pending_apr.approval_id)

                    if decision == "approve_all":
                        turn_auto_approved = True
                    elif decision == "reject":
                        approval_rejected = True
                    elif decision == "timeout":
                        approval_timeout = True

                # Reset timer after user approval wait so tool_time_ms reflects execution time
                t0 = time.perf_counter()

                if approval_rejected or approval_timeout:
                    tool_result_str = (
                        "Error: tool call rejected by user."
                        if approval_rejected
                        else "Error: tool call approval timed out (no confirmation received)."
                    )
                    tc_entry = {
                        "id": c["id"],
                        "name": display_name,
                        "label": display_label,
                        "kind": tool_kind,
                        "arguments": args,
                        "result": tool_result_str,
                        "status": "rejected",
                        "duration_ms": 0.0,
                    }
                    recorded_tool_calls.append(tc_entry)
                    yield sse(
                        {
                            "type": "status",
                            "status": _upsert_status(
                                {
                                    "id": tc_status_id,
                                    "action": "tool_call",
                                    "tool_call_id": c["id"],
                                    "step": steps_count,
                                    "description": display_name,
                                    "duration_ms": 0.0,
                                    "done": True,
                                    "timestamp": epoch_now(),
                                }
                            ),
                        }
                    )
                    yield sse({"type": "tool_call", "tool_call": tc_entry})
                    working_messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": c["id"],
                            "content": tool_result_str,
                        }
                    )
                    continue

                yield sse(
                    {
                        "type": "status",
                        "status": _upsert_status(
                            {
                                "id": tc_status_id,
                                "action": "tool_call",
                                "tool_call_id": c["id"],
                                "step": steps_count,
                                "description": display_name,
                                "done": False,
                                "timestamp": epoch_now(),
                            }
                        ),
                    }
                )
                yield sse(
                    {
                        "type": "tool_call",
                        "tool_call": {
                            "id": c["id"],
                            "name": display_name,
                            "label": display_label,
                            "kind": tool_kind,
                            "arguments": args,
                            "status": "running",
                            "approval_id": None,
                        },
                    }
                )

                tool_failed = False
                if spec is None:
                    tool_result_str = f"Error: unknown tool '{c['name']}'"
                    tool_failed = True
                elif spec["kind"] == "python":
                    ev_queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

                    async def _tool_event_emitter(ev: dict[str, Any]) -> None:
                        if isinstance(ev, dict):
                            await ev_queue.put(ev)

                    async def _run_py_tool() -> str:
                        try:
                            with bind_tool_emitter(
                                _tool_event_emitter,
                                already_seen_file_ids=current_turn_file_ids,
                            ):
                                res = await execute_python_tool(
                                    spec["code"],
                                    spec["method"],
                                    args,
                                    spec.get("valves"),
                                    user=tool_user_ctx,
                                    files=chat_files,
                                    chat_id=chat_id_out,
                                    message_id=assistant_msg_id if chat_id_out else None,
                                    event_emitter=_tool_event_emitter,
                                )
                            return (
                                res
                                if isinstance(res, str)
                                else json.dumps(res, ensure_ascii=False, default=str)
                            )
                        finally:
                            await ev_queue.put(None)

                    tool_task = asyncio.create_task(_run_py_tool())
                    while True:
                        ev = await ev_queue.get()
                        if ev is None:
                            break
                        ev_type = ev.get("type")
                        data_obj = ev.get("data") if isinstance(ev.get("data"), dict) else {}
                        if ev_type == "status":
                            desc = str(data_obj.get("description") or "").strip()
                            if desc and not data_obj.get("hidden"):
                                st_item: dict[str, Any] = {
                                    "description": desc,
                                    "done": bool(data_obj.get("done", False)),
                                    "action": str(data_obj.get("action") or "tool"),
                                    "timestamp": epoch_now(),
                                }
                                if data_obj.get("id"):
                                    st_item["id"] = str(data_obj["id"])
                                if data_obj.get("file_id"):
                                    st_item["file_id"] = str(data_obj["file_id"])
                                if data_obj.get("filename"):
                                    st_item["filename"] = str(data_obj["filename"])
                                if data_obj.get("detail"):
                                    st_item["detail"] = str(data_obj["detail"])
                                yield sse({"type": "status", "status": _upsert_status(st_item)})
                        elif ev_type == "chat:message:files":
                            emitted_files = data_obj.get("files") or []
                            if emitted_files:
                                seen_gen = {str(x.get("id") or "") for x in generated_attachments}
                                for f_item in emitted_files:
                                    if not isinstance(f_item, dict):
                                        continue
                                    fid_g = str(f_item.get("id") or "")
                                    fname_g = str(f_item.get("filename") or f_item.get("name") or "file")
                                    norm_g = {
                                        **f_item,
                                        "id": fid_g,
                                        "filename": fname_g,
                                        "name": fname_g,
                                        "size_bytes": int(f_item.get("size_bytes") or f_item.get("size") or 0),
                                        "url": f_item.get("url") or (f"/api/v1/files/{fid_g}/download" if fid_g else ""),
                                    }
                                    if not fid_g or fid_g not in seen_gen:
                                        generated_attachments.append(norm_g)
                                        if fid_g:
                                            seen_gen.add(fid_g)
                                yield sse({"type": "files", "files": generated_attachments})

                    try:
                        tool_result_str = await tool_task
                    except Exception as exc:
                        tool_result_str = f"Tool execution error: {exc}"
                        tool_failed = True
                else:
                    try:
                        res = await invoke_mcp_tool(
                            spec["url"],
                            spec["tool_name"],
                            args,
                            auth_token=spec["auth_token"],
                            extra_headers=spec["headers"],
                        )
                        tool_result_str = (
                            res if isinstance(res, str) else json.dumps(res, ensure_ascii=False, default=str)
                        )
                    except Exception as exc:
                        tool_result_str = f"MCP tool error: {exc}"
                        tool_failed = True

                # Also detect structured error JSON returned by tool
                if not tool_failed and tool_result_str.strip().startswith("{"):
                    try:
                        parsed_res = json.loads(tool_result_str)
                        if isinstance(parsed_res, dict) and (
                            parsed_res.get("status") in ("error", "failed")
                            or parsed_res.get("error")
                        ):
                            tool_failed = True
                    except Exception:
                        pass

                t_elapsed_ms = (time.perf_counter() - t0) * 1000.0
                total_tool_ms += t_elapsed_ms
                tc_entry = {
                    "id": c["id"],
                    "name": display_name,
                    "label": display_label,
                    "arguments": args,
                    "result": tool_result_str[:12000],
                    "status": "error" if tool_failed else "done",
                    "duration_ms": round(t_elapsed_ms, 1),
                }
                recorded_tool_calls.append(tc_entry)
                yield sse(
                    {
                        "type": "status",
                        "status": _upsert_status(
                            {
                                "id": tc_status_id,
                                "action": "tool_call",
                                "tool_call_id": c["id"],
                                "step": steps_count,
                                "description": display_name,
                                "duration_ms": round(t_elapsed_ms, 1),
                                "done": True,
                                "timestamp": epoch_now(),
                            }
                        ),
                    }
                )
                yield sse({"type": "tool_call", "tool_call": tc_entry})
                working_messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": c["id"],
                        "content": tool_result_str[:8000],
                    }
                )

        # Calibrate context breakdown against the real upstream prompt_tokens of the final step
        est_prompt_sum = system_tokens_est + tools_tokens_est + messages_tokens_est
        if last_step_prompt_tokens > 0 and est_prompt_sum > 0:
            scale = last_step_prompt_tokens / est_prompt_sum
            cal_sys = round(system_tokens_est * scale)
            cal_tools = round(tools_tokens_est * scale)
            cal_msgs = max(0, last_step_prompt_tokens - cal_sys - cal_tools) + last_step_completion_tokens
        else:
            cal_sys = system_tokens_est
            cal_tools = tools_tokens_est
            cal_msgs = messages_tokens_est + last_step_completion_tokens

        avg_ttft_ms = round(sum(ttft_samples) / len(ttft_samples), 1) if ttft_samples else round(total_model_ms, 1)
        tps = round(total_completion_tokens / total_gen_sec, 1) if total_gen_sec > 0 and total_completion_tokens > 0 else 0.0
        usage: dict[str, Any] = {
            "prompt_tokens": total_prompt_tokens,
            "cached_tokens": total_cached_tokens,
            "completion_tokens": total_completion_tokens,
            "total_tokens": total_prompt_tokens + total_completion_tokens,
            "steps": steps_count,
            "ttft_ms": avg_ttft_ms,
            "model_time_ms": round(total_model_ms, 1),
            "tool_time_ms": round(total_tool_ms, 1),
            "tps": tps,
            "context_window": context_window,
            "system_tokens": cal_sys,
            "tools_tokens": cal_tools,
            "messages_tokens": cal_msgs,
        }
        yield sse({"type": "usage", "usage": usage})

        full_content = "".join(content_parts)
        full_reasoning = "".join(reasoning_parts) or None

        # Resolve authoritative FileRecord metadata for all /api/v1/files/<id> links in the answer
        referenced_fids = list(
            dict.fromkeys(re.findall(r"/api/v1/files/([0-9a-fA-F-]{8,64})", full_content or ""))
        )
        if referenced_fids:
            async with AsyncSessionLocal() as ref_db:
                ref_rows = (
                    await ref_db.execute(select(FileRecord).where(FileRecord.id.in_(referenced_fids)))
                ).scalars().all()
                ref_map = {r.id: r for r in ref_rows}
            seen_gen_ids = {str(x.get("id") or "") for x in generated_attachments if isinstance(x, dict)}
            for fid_ref in referenced_fids:
                if fid_ref in seen_gen_ids or fid_ref not in ref_map:
                    continue
                fr = ref_map[fid_ref]
                generated_attachments.append(
                    {
                        "id": fr.id,
                        "file_id": fr.id,
                        "filename": fr.filename,
                        "name": fr.filename,
                        "content_type": fr.content_type,
                        "size_bytes": fr.size_bytes,
                        "size": fr.size_bytes,
                        "url": f"/api/v1/files/{fr.id}/download",
                    }
                )
                seen_gen_ids.add(fr.id)

        if chat_id_out:
            async with AsyncSessionLocal() as save_db:
                msg_row = (
                    await save_db.execute(select(ChatMessage).where(ChatMessage.id == assistant_msg_id))
                ).scalar_one_or_none()
                if msg_row is not None:
                    msg_row.content = full_content
                    msg_row.reasoning = full_reasoning
                    msg_row.sources = sources
                    msg_row.tool_calls = recorded_tool_calls
                    msg_row.status_history = status_history
                    if generated_attachments:
                        existing_att = list(msg_row.attachments or [])
                        seen_att = {str(x.get("id") or "") for x in existing_att if isinstance(x, dict)}
                        for ga in generated_attachments:
                            ga_id = str(ga.get("id") or "")
                            if not ga_id or ga_id not in seen_att:
                                existing_att.append(ga)
                                if ga_id:
                                    seen_att.add(ga_id)
                        msg_row.attachments = existing_att
                    msg_row.usage = usage
                    msg_row.done = True
                    msg_row.updated_at = epoch_now()
                    await save_db.commit()

                # Auto-generate concise inductive title for new / unsummarized / greeting-only chats
                if _should_auto_generate_title(chat_title_out, is_new_chat, raw_msg_records) and full_content.strip():
                    try:
                        title_messages = [
                            {"role": r_role, "content": r_content, "attachments": r_atts}
                            for r_role, r_content, r_atts in raw_msg_records
                        ] + [
                            {
                                "role": "assistant",
                                "content": full_content,
                                "attachments": generated_attachments,
                            }
                        ]
                        cleaned_title = await generate_conversation_title(
                            save_db,
                            body.model_id,
                            title_messages,
                            respect_setting=True,
                        )
                        if cleaned_title:
                            chat_row = (
                                await save_db.execute(select(Chat).where(Chat.id == chat_id_out))
                            ).scalar_one_or_none()
                            if chat_row is not None:
                                chat_row.title = cleaned_title
                                chat_row.updated_at = epoch_now()
                                await save_db.commit()
                                yield sse(
                                    {
                                        "type": "title",
                                        "chat_id": chat_id_out,
                                        "title": cleaned_title,
                                    }
                                )
                    except Exception as exc:
                        log.warning("Auto title generation failed for chat %s: %s", chat_id_out, exc)

                # Async fire-and-forget Langfuse trace sync
                try:
                    from app.services.langfuse_sync import record_generation_trace

                    await record_generation_trace(
                        save_db,
                        user_id=user_id_str,
                        chat_id=chat_id_out,
                        model_id=body.model_id,
                        prompt=body.prompt,
                        completion=full_content,
                        usage=usage,
                    )
                except Exception:
                    pass

        # Record lightweight usage log for BOTH saved chats and temporary chats (zero content stored)
        await record_model_usage_log(
            user_id=user_id_str,
            model_id=meter_model_id,
            base_model_id=meter_base_model_id,
            chat_id=chat_id_out or body.chat_id,
            message_id=assistant_msg_id if chat_id_out else None,
            source=meter_source,
            usage=usage,
        )

        yield sse(
            {
                "type": "done",
                "usage": usage,
                "sources": sources,
                "tool_calls": recorded_tool_calls,
                "status_history": status_history,
                "attachments": generated_attachments,
            }
        )

    return StreamingResponse(event_stream(), media_type="text/event-stream")
