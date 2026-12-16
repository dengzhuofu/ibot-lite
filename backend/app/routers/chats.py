"""Folders, conversations, message tree, streaming SSE completions, sharing, and search routes."""

from __future__ import annotations

import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal, get_db
from app.core.security import get_verified_user
from app.models.auth import User
from app.models.base import epoch_now
from app.models.chat import Chat, ChatMessage, Folder, SharedChat
from app.services.chat_engine import (
    build_enriched_system_prompt,
    compact_conversation_messages,
    resolve_upstream_target,
    stream_openai_completion,
)

router = APIRouter()


class FolderPayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    parent_id: str | None = None
    description: str = ""
    is_expanded: bool = True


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
    if body.folder_id is not None:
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
    user_msg_id = str(uuid.uuid4())
    assistant_msg_id = str(uuid.uuid4())

    if not body.temporary:
        if body.chat_id:
            chat = (
                await db.execute(select(Chat).where(Chat.id == body.chat_id, Chat.user_id == user.id))
            ).scalar_one_or_none()
        if chat is None:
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
        usage: dict[str, Any] = {}

        async for ev in stream_openai_completion(
            conn=conn,
            upstream_model=upstream_model,
            messages=conv_messages,
            params=merged_params,
        ):
            if ev["type"] == "delta":
                content_parts.append(ev["content"])
                yield sse(ev)
            elif ev["type"] == "reasoning":
                reasoning_parts.append(ev["content"])
                yield sse(ev)
            elif ev["type"] == "usage":
                usage = ev["usage"]
                yield sse(ev)
            elif ev["type"] == "error":
                content_parts.append(f"\n\n> Error: {ev['message']}")
                yield sse(ev)
            elif ev["type"] == "done":
                break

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
                    msg_row.usage = usage
                    msg_row.done = True
                    msg_row.updated_at = epoch_now()
                    await save_db.commit()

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
