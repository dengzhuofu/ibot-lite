"""Channels collaboration routes with @AI reply support, reactions, webhooks, and WebSocket broadcast."""

from __future__ import annotations

import secrets
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_verified_user
from app.models.auth import User
from app.models.base import epoch_now
from app.models.collaboration import Channel, ChannelMember, ChannelMessage
from app.services.chat_engine import complete_once
from app.services.usage_metering import record_model_usage_log

router = APIRouter()


class ChannelHub:
    """Lightweight in-process WebSocket pub/sub hub for live channel messages."""

    def __init__(self) -> None:
        self._rooms: dict[str, set[WebSocket]] = defaultdict(set)

    async def join(self, channel_id: str, ws: WebSocket) -> None:
        await ws.accept()
        self._rooms[channel_id].add(ws)

    def leave(self, channel_id: str, ws: WebSocket) -> None:
        self._rooms[channel_id].discard(ws)

    async def broadcast(self, channel_id: str, payload: dict) -> None:
        dead: list[WebSocket] = []
        for ws in list(self._rooms.get(channel_id, ())):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._rooms[channel_id].discard(ws)


hub = ChannelHub()


class ChannelPayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    description: str = ""
    is_private: bool = False


class ChannelMessagePayload(BaseModel):
    content: str = Field(min_length=1)
    parent_id: str | None = None
    model_id: str | None = None
    invoke_ai: bool = False


class ReactionPayload(BaseModel):
    emoji: str = Field(min_length=1, max_length=16)


def _serialize_message(m: ChannelMessage) -> dict:
    return {
        "id": m.id,
        "channel_id": m.channel_id,
        "user_id": m.user_id,
        "parent_id": m.parent_id,
        "author_name": m.author_name,
        "is_ai": m.is_ai,
        "model_id": m.model_id,
        "content": m.content,
        "attachments": m.attachments or [],
        "reactions": m.reactions or {},
        "created_at": m.created_at,
        "updated_at": m.updated_at,
    }


@router.get("/")
async def list_channels(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(Channel).order_by(Channel.created_at.asc()))).scalars().all()
    if not rows:
        now = epoch_now()
        default_ch = Channel(
            name="general",
            description="Company-wide AI collaboration channel",
            is_private=False,
            webhook_token=secrets.token_hex(16),
            created_by=user.id,
            created_at=now,
            updated_at=now,
        )
        db.add(default_ch)
        await db.commit()
        rows = [default_ch]

    return [
        {
            "id": c.id,
            "name": c.name,
            "description": c.description,
            "is_private": c.is_private,
            "webhook_token": c.webhook_token,
            "created_at": c.created_at,
        }
        for c in rows
    ]


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_channel(
    body: ChannelPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    ch = Channel(
        name=body.name.strip().lstrip("#"),
        description=body.description.strip(),
        is_private=body.is_private,
        webhook_token=secrets.token_hex(16),
        created_by=user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(ch)
    await db.flush()
    db.add(ChannelMember(channel_id=ch.id, user_id=user.id, role="owner", created_at=now))
    await db.commit()
    return {
        "id": ch.id,
        "name": ch.name,
        "description": ch.description,
        "is_private": ch.is_private,
        "webhook_token": ch.webhook_token,
        "created_at": ch.created_at,
    }


@router.delete("/{channel_id}")
async def delete_channel(
    channel_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    ch = (await db.execute(select(Channel).where(Channel.id == channel_id))).scalar_one_or_none()
    if ch is None:
        raise HTTPException(status_code=404, detail="Channel not found.")
    if user.role != "admin" and ch.created_by != user.id:
        raise HTTPException(status_code=403, detail="Not authorized.")
    await db.delete(ch)
    await db.commit()
    return {"status": "ok"}


@router.get("/{channel_id}/messages")
async def list_channel_messages(
    channel_id: str,
    _user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(ChannelMessage)
            .where(ChannelMessage.channel_id == channel_id)
            .order_by(ChannelMessage.created_at.asc())
            .limit(200)
        )
    ).scalars().all()
    return [_serialize_message(m) for m in rows]


@router.post("/{channel_id}/messages", status_code=status.HTTP_201_CREATED)
async def post_channel_message(
    channel_id: str,
    body: ChannelMessagePayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    ch = (await db.execute(select(Channel).where(Channel.id == channel_id))).scalar_one_or_none()
    if ch is None:
        raise HTTPException(status_code=404, detail="Channel not found.")

    now = epoch_now()
    msg = ChannelMessage(
        channel_id=channel_id,
        user_id=user.id,
        parent_id=body.parent_id,
        author_name=user.name,
        is_ai=False,
        content=body.content.strip(),
        created_at=now,
        updated_at=now,
    )
    db.add(msg)
    await db.commit()
    serialized = _serialize_message(msg)
    await hub.broadcast(channel_id, {"type": "message", "message": serialized})

    ai_reply_serialized = None
    trigger_ai = body.invoke_ai or ("@ibot" in body.content.lower()) or ("@ai" in body.content.lower())
    if trigger_ai:
        recent = (
            await db.execute(
                select(ChannelMessage)
                .where(ChannelMessage.channel_id == channel_id)
                .order_by(ChannelMessage.created_at.desc())
                .limit(10)
            )
        ).scalars().all()
        recent.reverse()
        llm_msgs = [
            {
                "role": "system",
                "content": f"You are iBot collaborating inside enterprise channel #{ch.name}. Reply concisely.",
            }
        ] + [
            {
                "role": "assistant" if r.is_ai else "user",
                "content": f"{r.author_name}: {r.content}" if not r.is_ai else r.content,
            }
            for r in recent
        ]
        reply_text, channel_usage = await complete_once(db, body.model_id or "default", llm_msgs)
        ai_msg = ChannelMessage(
            channel_id=channel_id,
            user_id=None,
            parent_id=body.parent_id or msg.id,
            author_name=f"iBot ({body.model_id or 'Assistant'})",
            is_ai=True,
            model_id=body.model_id or "default",
            content=reply_text,
            created_at=epoch_now(),
            updated_at=epoch_now(),
        )
        db.add(ai_msg)
        await db.commit()
        await record_model_usage_log(
            user_id=user.id,
            model_id=body.model_id or "default",
            chat_id=channel_id,
            message_id=ai_msg.id,
            source="channel",
            usage=channel_usage,
        )
        ai_reply_serialized = _serialize_message(ai_msg)
        await hub.broadcast(channel_id, {"type": "message", "message": ai_reply_serialized})

    return {"message": serialized, "ai_reply": ai_reply_serialized}


@router.post("/{channel_id}/messages/{message_id}/react")
async def toggle_reaction(
    channel_id: str,
    message_id: str,
    body: ReactionPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    msg = (
        await db.execute(
            select(ChannelMessage).where(
                ChannelMessage.id == message_id,
                ChannelMessage.channel_id == channel_id,
            )
        )
    ).scalar_one_or_none()
    if msg is None:
        raise HTTPException(status_code=404, detail="Message not found.")
    reactions = dict(msg.reactions or {})
    users = list(reactions.get(body.emoji, []))
    if user.id in users:
        users.remove(user.id)
    else:
        users.append(user.id)
    if users:
        reactions[body.emoji] = users
    else:
        reactions.pop(body.emoji, None)
    msg.reactions = reactions
    await db.commit()
    return {"reactions": reactions}


@router.websocket("/{channel_id}/ws")
async def channel_websocket(channel_id: str, ws: WebSocket):
    await hub.join(channel_id, ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        hub.leave(channel_id, ws)
