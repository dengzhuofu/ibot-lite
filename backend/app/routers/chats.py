"""Folders, conversations, message tree, streaming SSE completions, sharing, and search routes."""

from __future__ import annotations

import json
import re
import time
import uuid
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
from app.services.chat_engine import (
    build_enriched_system_prompt,
    compact_conversation_messages,
    complete_once,
    resolve_upstream_target,
    stream_openai_completion,
)
from app.services.mcp_client import invoke_mcp_tool
from app.services.python_runner import execute_python_tool

router = APIRouter()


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
    prompt: str = Field(min_length=1)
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
    history_messages: list[dict[str, str]] = Field(default_factory=list)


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
            title = body.prompt.strip().splitlines()[0][:60] or "New Chat"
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

    # Build conversation history
    conv_messages: list[dict[str, Any]] = []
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
            conv_messages.append({"role": m.role, "content": m.content})
    else:
        for hm in body.history_messages:
            conv_messages.append({"role": hm.get("role", "user"), "content": hm.get("content", "")})
        conv_messages.append({"role": "user", "content": body.prompt})

    custom_model, conn, upstream_model = await resolve_upstream_target(db, body.model_id)
    sources: list[dict[str, Any]] = []
    rag_context = ""
    web_context = ""

    # Optional RAG retrieval across attached knowledge bases
    kb_ids = list(dict.fromkeys((custom_model.knowledge_ids if custom_model else []) + body.knowledge_ids))
    if kb_ids:
        try:
            from app.retrieval.service import search_knowledge_bases

            hits = await search_knowledge_bases(db, kb_ids, body.prompt)
            if hits:
                rag_lines = []
                for idx, h in enumerate(hits, start=1):
                    sources.append(
                        {
                            "type": "knowledge",
                            "index": idx,
                            "title": h.get("filename") or h.get("knowledge_name") or f"Doc #{idx}",
                            "snippet": h["content"][:220],
                            "score": round(float(h.get("score", 0.0)), 4),
                        }
                    )
                    rag_lines.append(f"[{idx}] ({h.get('filename', 'doc')}): {h['content']}")
                rag_context = "\n\n".join(rag_lines)
        except Exception:
            pass

    # Optional Web Search via Tavily or SearXNG
    if body.web_search:
        try:
            from app.retrieval.web_search.service import run_web_search

            web_hits = await run_web_search(db, body.prompt, engine_override=body.web_search_engine)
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
                    web_lines.append(f"[W{idx}] {item.get('title')} ({item.get('url')}): {item.get('snippet')}")
                web_context = "\n\n".join(web_lines)
        except Exception:
            pass

    sys_prompt = await build_enriched_system_prompt(
        db,
        user=user,
        custom_model=custom_model,
        skill_ids=body.skill_ids,
        rag_context=rag_context,
        web_context=web_context,
        user_query=body.prompt,
    )
    if sys_prompt:
        conv_messages = [{"role": "system", "content": sys_prompt}] + conv_messages

    conv_messages, was_compacted = compact_conversation_messages(conv_messages)
    merged_params = {**(custom_model.params if custom_model else {}), **body.params}
    chat_id_out = chat.id if chat else None
    chat_title_out = chat.title if chat else "Temporary Chat"
    user_id_str = user.id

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
        user_group_ids = await get_user_group_ids(db, user.id)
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
                                    "required": param_names,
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
                        "auth_token": token_str,
                        "headers": extra_headers,
                        "label": f"{srv.name}:{t_name}",
                    }

    def _est_tokens(text_val: str) -> int:
        if not text_val:
            return 0
        return max(1, int(len(text_val) / 3.2))

    system_tokens_est = sum(
        _est_tokens(str(m.get("content", ""))) for m in conv_messages if m.get("role") == "system"
    )
    messages_tokens_est = sum(
        _est_tokens(str(m.get("content", ""))) for m in conv_messages if m.get("role") != "system"
    )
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

        yield sse(
            {
                "type": "meta",
                "chat_id": chat_id_out,
                "title": chat_title_out,
                "user_message_id": user_msg_id,
                "assistant_message_id": assistant_msg_id,
                "compacted": was_compacted,
                "sources": sources,
            }
        )

        content_parts: list[str] = []
        reasoning_parts: list[str] = []
        recorded_tool_calls: list[dict[str, Any]] = []
        working_messages = list(conv_messages)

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

        for _step in range(max_steps):
            steps_count += 1
            step_start = time.perf_counter()
            first_tok_ts: float | None = None
            step_usage: dict[str, Any] = {}
            step_content_parts: list[str] = []
            pending_calls: dict[int, dict[str, str]] = {}
            had_error = False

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
                    step_content_parts.append(ev["content"])
                    content_parts.append(ev["content"])
                    yield sse(ev)
                elif ev["type"] == "reasoning":
                    if first_tok_ts is None:
                        first_tok_ts = time.perf_counter()
                    reasoning_parts.append(ev["content"])
                    yield sse(ev)
                elif ev["type"] == "tool_calls":
                    if first_tok_ts is None:
                        first_tok_ts = time.perf_counter()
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
                    had_error = True
                    content_parts.append(f"\n\n> Error: {ev['message']}")
                    yield sse(ev)
                elif ev["type"] == "done":
                    break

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

                if spec is None:
                    tool_result_str = f"Error: unknown tool '{c['name']}'"
                elif spec["kind"] == "python":
                    try:
                        res = await execute_python_tool(
                            spec["code"], spec["method"], args, spec.get("valves")
                        )
                        tool_result_str = (
                            res if isinstance(res, str) else json.dumps(res, ensure_ascii=False, default=str)
                        )
                    except Exception as exc:
                        tool_result_str = f"Tool execution error: {exc}"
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

                t_elapsed_ms = (time.perf_counter() - t0) * 1000.0
                total_tool_ms += t_elapsed_ms
                recorded_tool_calls.append(
                    {
                        "id": c["id"],
                        "name": spec["label"] if spec else c["name"],
                        "arguments": args,
                        "duration_ms": round(t_elapsed_ms, 1),
                    }
                )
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
                    msg_row.usage = usage
                    msg_row.done = True
                    msg_row.updated_at = epoch_now()
                    await save_db.commit()

                # Auto-generate concise summarized title for brand-new conversations
                if is_new_chat and conn is not None and full_content.strip():
                    try:
                        iface_row = (
                            await save_db.execute(
                                select(SystemConfig).where(SystemConfig.key == "interface_settings")
                            )
                        ).scalar_one_or_none()
                        iface_cfg = (
                            iface_row.value
                            if iface_row and isinstance(iface_row.value, dict)
                            else {}
                        )
                        if iface_cfg.get("enable_title_generation", True) is not False:
                            custom_tpl = str(iface_cfg.get("title_generation_prompt") or "").strip()
                            user_snippet = body.prompt.strip()[:400]
                            asst_snippet = full_content.strip()[:500]
                            if custom_tpl:
                                title_prompt = custom_tpl.replace(
                                    "{{MESSAGES:END:2}}",
                                    f"User: {user_snippet}\nAssistant: {asst_snippet}",
                                )
                            else:
                                title_prompt = (
                                    "Generate an ultra-short topic title for this conversation in the SAME language as the user.\n"
                                    "Strict rules:\n"
                                    "- Chinese: 4 to 8 characters max (e.g. '报销流程咨询', 'SQL 查询优化', '日常问候').\n"
                                    "- English: 2 to 5 words max (e.g. 'Expense Policy', 'SQL Query Tuning', 'Casual Greeting').\n"
                                    "- Noun phrase only. No full sentences, no quotes, no prefixes, no markdown, no punctuation.\n"
                                    "- Output ONLY the title text.\n\n"
                                    f"User: {user_snippet}\nAssistant: {asst_snippet}"
                                )
                            raw_title, _ = await complete_once(
                                save_db,
                                body.model_id,
                                [{"role": "user", "content": title_prompt}],
                                params={"max_tokens": 24, "temperature": 0.1},
                            )
                            cleaned_title = (
                                re.sub(r"<think>[\s\S]*?</think>", "", raw_title or "")
                                .strip()
                                .splitlines()[0]
                                if (raw_title or "").strip()
                                else ""
                            )
                            cleaned_title = re.sub(
                                r"^(?:标题|主题|总结|title|topic)\s*[:：]\s*",
                                "",
                                cleaned_title,
                                flags=re.IGNORECASE,
                            )
                            cleaned_title = cleaned_title.strip(" \"'`#*《》【】[]()：:。.!！?？-—")
                            # Keep concise head if model still appends a subtitle after colon/dash
                            for sep in ("：", ":", " — ", " - "):
                                if sep in cleaned_title:
                                    head = cleaned_title.split(sep, 1)[0].strip()
                                    if len(head) >= 4:
                                        cleaned_title = head
                                        break
                            has_cjk = any("\u4e00" <= ch <= "\u9fff" for ch in cleaned_title)
                            max_len = 16 if has_cjk else 36
                            if len(cleaned_title) > max_len:
                                cleaned_title = cleaned_title[:max_len].rstrip(" ,;-—")
                            if cleaned_title and not cleaned_title.startswith("[Error:"):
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
                    except Exception:
                        pass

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

        yield sse({"type": "done", "usage": usage, "sources": sources})

    return StreamingResponse(event_stream(), media_type="text/event-stream")
