"""Enterprise analytics overview routes for administrators."""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_admin_user, get_verified_user
from app.models.auth import User
from app.models.base import epoch_now
from app.models.chat import Chat, ChatMessage
from app.models.extensions import McpServer
from app.models.knowledge import FileRecord, KnowledgeBase

router = APIRouter()


@router.get("/overview")
async def get_analytics_overview(
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    seven_days_ago = now - 7 * 86400
    fourteen_days_ago = now - 14 * 86400

    total_users = (await db.execute(select(func.count(User.id)))).scalar_one() or 0
    active_users_7d = (
        await db.execute(select(func.count(User.id)).where(User.last_active_at >= seven_days_ago))
    ).scalar_one() or 0
    total_chats = (await db.execute(select(func.count(Chat.id)))).scalar_one() or 0
    total_messages = (await db.execute(select(func.count(ChatMessage.id)))).scalar_one() or 0
    total_files = (await db.execute(select(func.count(FileRecord.id)))).scalar_one() or 0
    total_kbs = (await db.execute(select(func.count(KnowledgeBase.id)))).scalar_one() or 0
    total_mcps = (await db.execute(select(func.count(McpServer.id)))).scalar_one() or 0

    msg_rows = (
        await db.execute(
            select(
                ChatMessage.model_id,
                ChatMessage.usage,
                ChatMessage.created_at,
                ChatMessage.chat_id,
            ).where(ChatMessage.created_at >= fourteen_days_ago)
        )
    ).all()

    prompt_tokens = 0
    completion_tokens = 0
    total_tokens = 0
    model_counter: Counter[str] = Counter()
    daily_msgs: dict[str, int] = defaultdict(int)
    daily_chats: dict[str, set[str]] = defaultdict(set)

    for model_id, usage, created_at, chat_id in msg_rows:
        if model_id:
            model_counter[model_id] += 1
        if isinstance(usage, dict):
            prompt_tokens += int(usage.get("prompt_tokens") or 0)
            completion_tokens += int(usage.get("completion_tokens") or 0)
            total_tokens += int(usage.get("total_tokens") or 0)
        day_key = datetime.fromtimestamp(created_at, tz=timezone.utc).strftime("%m-%d")
        daily_msgs[day_key] += 1
        daily_chats[day_key].add(chat_id)

    today = datetime.now(timezone.utc).date()
    trend = []
    for offset in range(13, -1, -1):
        d = (today - timedelta(days=offset)).strftime("%m-%d")
        trend.append(
            {
                "date": d,
                "messages": daily_msgs.get(d, 0),
                "active_chats": len(daily_chats.get(d, set())),
            }
        )

    top_models = [{"model": m, "count": c} for m, c in model_counter.most_common(8)]

    return {
        "summary": {
            "total_users": total_users,
            "active_users_7d": active_users_7d,
            "total_chats": total_chats,
            "total_messages": total_messages,
            "total_files": total_files,
            "total_kbs": total_kbs,
            "total_mcps": total_mcps,
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": total_tokens,
        },
        "top_models": top_models,
        "daily_trend": trend,
    }


@router.get("/me")
async def get_personal_usage(
    days: int = 30,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Return personal usage metrics for the Personal Settings -> Usage tab."""
    clamped_days = max(7, min(365, days))
    now = epoch_now()
    since = now - clamped_days * 86400

    chats = (
        await db.execute(select(Chat.id, Chat.created_at).where(Chat.user_id == user.id))
    ).all()
    chat_ids = [cid for cid, _ in chats]
    total_chats = len(chat_ids)

    if not chat_ids:
        today = datetime.now(timezone.utc).date()
        trend = [
            {"date": (today - timedelta(days=offset)).strftime("%m-%d"), "messages": 0, "tokens": 0}
            for offset in range(13, -1, -1)
        ]
        return {
            "summary": {
                "total_chats": 0,
                "user_messages": 0,
                "assistant_messages": 0,
                "total_tokens": 0,
                "avg_tokens_per_chat": 0,
                "avg_messages_per_active_day": 0,
                "active_days": 0,
                "models_used": 0,
            },
            "top_models": [],
            "top_tools": [],
            "daily_trend": trend,
        }

    msgs = (
        await db.execute(
            select(
                ChatMessage.role,
                ChatMessage.model_id,
                ChatMessage.usage,
                ChatMessage.tool_calls,
                ChatMessage.created_at,
            ).where(ChatMessage.chat_id.in_(chat_ids), ChatMessage.created_at >= since)
        )
    ).all()

    user_msgs = 0
    assistant_msgs = 0
    total_tokens = 0
    model_counter: Counter[str] = Counter()
    tool_counter: Counter[str] = Counter()
    daily_msgs: dict[str, int] = defaultdict(int)
    daily_tokens: dict[str, int] = defaultdict(int)
    active_days_set: set[str] = set()

    for role, model_id, usage, tool_calls, created_at in msgs:
        if role == "user":
            user_msgs += 1
        elif role == "assistant":
            assistant_msgs += 1
        if model_id:
            model_counter[model_id] += 1
        tok = 0
        if isinstance(usage, dict):
            tok = int(usage.get("total_tokens") or 0) or (
                int(usage.get("prompt_tokens") or 0) + int(usage.get("completion_tokens") or 0)
            )
            total_tokens += tok
        if isinstance(tool_calls, list):
            for tc in tool_calls:
                if isinstance(tc, dict):
                    tname = tc.get("name") or (tc.get("function") or {}).get("name")
                    if tname:
                        tool_counter[str(tname)] += 1
        day_iso = datetime.fromtimestamp(created_at, tz=timezone.utc).strftime("%Y-%m-%d")
        active_days_set.add(day_iso)
        day_key = datetime.fromtimestamp(created_at, tz=timezone.utc).strftime("%m-%d")
        daily_msgs[day_key] += 1
        daily_tokens[day_key] += tok

    today = datetime.now(timezone.utc).date()
    trend = []
    for offset in range(13, -1, -1):
        d = (today - timedelta(days=offset)).strftime("%m-%d")
        trend.append(
            {
                "date": d,
                "messages": daily_msgs.get(d, 0),
                "tokens": daily_tokens.get(d, 0),
            }
        )

    active_days = len(active_days_set)
    total_msgs = user_msgs + assistant_msgs
    return {
        "summary": {
            "total_chats": total_chats,
            "user_messages": user_msgs,
            "assistant_messages": assistant_msgs,
            "total_tokens": total_tokens,
            "avg_tokens_per_chat": round(total_tokens / total_chats) if total_chats else 0,
            "avg_messages_per_active_day": round(total_msgs / active_days, 1) if active_days else 0,
            "active_days": active_days,
            "models_used": len(model_counter),
        },
        "top_models": [{"model": m, "count": c} for m, c in model_counter.most_common(10)],
        "top_tools": [{"name": t, "count": c} for t, c in tool_counter.most_common(10)],
        "daily_trend": trend,
    }
