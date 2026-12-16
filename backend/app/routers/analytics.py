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
    days: int = 365,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Return personal usage metrics matching iBot's Usage panel (heatmap, streaks, insights)."""
    clamped_days = max(30, min(365, days))
    today = datetime.now(timezone.utc).date()
    start_date = today - timedelta(days=clamped_days - 1)

    chats = (
        await db.execute(select(Chat.id, Chat.created_at).where(Chat.user_id == user.id))
    ).all()
    chat_ids = [cid for cid, _ in chats]
    total_chats = len(chat_ids)

    # Pre-build ordered daily buckets covering the last `clamped_days` days
    day_keys: list[str] = [
        (start_date + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(clamped_days)
    ]
    day_tokens: dict[str, int] = {k: 0 for k in day_keys}
    day_msgs: dict[str, int] = {k: 0 for k in day_keys}
    day_chats: dict[str, set[str]] = {k: set() for k in day_keys}
    day_models: dict[str, Counter[str]] = {k: Counter() for k in day_keys}

    user_msgs = 0
    assistant_msgs = 0
    lifetime_tokens = 0
    model_msg_counter: Counter[str] = Counter()
    model_token_counter: Counter[str] = Counter()
    tool_counter: Counter[str] = Counter()
    all_active_days: set[str] = set()
    chat_bounds: dict[str, list[int]] = {}  # chat_id -> [min_ts, max_ts]

    if chat_ids:
        msgs = (
            await db.execute(
                select(
                    ChatMessage.chat_id,
                    ChatMessage.role,
                    ChatMessage.model_id,
                    ChatMessage.usage,
                    ChatMessage.tool_calls,
                    ChatMessage.created_at,
                ).where(ChatMessage.chat_id.in_(chat_ids))
            )
        ).all()

        for chat_id, role, model_id, usage, tool_calls, created_at in msgs:
            ts = int(created_at or 0)
            if ts > 0:
                bounds = chat_bounds.get(chat_id)
                if bounds is None:
                    chat_bounds[chat_id] = [ts, ts]
                else:
                    if ts < bounds[0]:
                        bounds[0] = ts
                    if ts > bounds[1]:
                        bounds[1] = ts

            if role == "user":
                user_msgs += 1
            elif role == "assistant":
                assistant_msgs += 1

            tok = 0
            if isinstance(usage, dict):
                tok = int(usage.get("total_tokens") or 0) or (
                    int(usage.get("prompt_tokens") or 0) + int(usage.get("completion_tokens") or 0)
                )
            lifetime_tokens += tok

            if model_id:
                model_msg_counter[model_id] += 1
                model_token_counter[model_id] += tok

            if isinstance(tool_calls, list):
                for tc in tool_calls:
                    if isinstance(tc, dict):
                        tname = tc.get("name") or (tc.get("function") or {}).get("name")
                        if tname:
                            tool_counter[str(tname)] += 1

            if ts > 0:
                day_iso = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
                all_active_days.add(day_iso)
                if day_iso in day_msgs:
                    day_msgs[day_iso] += 1
                    day_tokens[day_iso] += tok
                    day_chats[day_iso].add(chat_id)
                    if model_id:
                        day_models[day_iso][model_id] += 1

    # Compute streaks & peak daily tokens across all active days
    sorted_days = sorted(all_active_days)
    longest_streak = 0
    run = 0
    prev_d = None
    for d_str in sorted_days:
        d_obj = datetime.strptime(d_str, "%Y-%m-%d").date()
        if prev_d is not None and (d_obj - prev_d).days == 1:
            run += 1
        else:
            run = 1
        if run > longest_streak:
            longest_streak = run
        prev_d = d_obj

    current_streak = 0
    cursor = today
    if cursor.strftime("%Y-%m-%d") not in all_active_days:
        cursor = today - timedelta(days=1)
    while cursor.strftime("%Y-%m-%d") in all_active_days:
        current_streak += 1
        cursor = cursor - timedelta(days=1)

    longest_chat_seconds = 0
    for min_ts, max_ts in chat_bounds.values():
        span = max(0, max_ts - min_ts)
        if span > longest_chat_seconds:
            longest_chat_seconds = span

    peak_daily_tokens = max(day_tokens.values(), default=0)

    # Build daily, weekly, and cumulative heatmaps matching iBot Usage.svelte
    heatmap = []
    weekly_agg: dict[str, dict[str, Any]] = {}
    cum_tokens = 0
    cum_msgs = 0
    cum_chats: set[str] = set()
    cum_models: Counter[str] = Counter()
    cumulative_heatmap = []

    for d_iso in day_keys:
        m_dict = dict(day_models[d_iso])
        entry = {
            "date": d_iso,
            "tokens": day_tokens[d_iso],
            "messages": day_msgs[d_iso],
            "chats": len(day_chats[d_iso]),
            "models": m_dict,
        }
        heatmap.append(entry)

        d_obj = datetime.strptime(d_iso, "%Y-%m-%d").date()
        wk_start = (d_obj - timedelta(days=d_obj.weekday())).strftime("%Y-%m-%d")
        wk = weekly_agg.get(wk_start)
        if wk is None:
            wk = {
                "date": wk_start,
                "tokens": 0,
                "messages": 0,
                "chat_ids": set(),
                "models": Counter(),
            }
            weekly_agg[wk_start] = wk
        wk["tokens"] += day_tokens[d_iso]
        wk["messages"] += day_msgs[d_iso]
        wk["chat_ids"].update(day_chats[d_iso])
        wk["models"].update(day_models[d_iso])

        cum_tokens += day_tokens[d_iso]
        cum_msgs += day_msgs[d_iso]
        cum_chats.update(day_chats[d_iso])
        cum_models.update(day_models[d_iso])
        cumulative_heatmap.append(
            {
                "date": d_iso,
                "tokens": cum_tokens,
                "messages": cum_msgs,
                "chats": len(cum_chats),
                "models": dict(cum_models),
            }
        )

    weekly_heatmap = [
        {
            "date": wk["date"],
            "tokens": wk["tokens"],
            "messages": wk["messages"],
            "chats": len(wk["chat_ids"]),
            "models": dict(wk["models"]),
        }
        for wk in weekly_agg.values()
    ]

    total_msgs = user_msgs + assistant_msgs
    active_days = len(all_active_days)
    user_share = round((user_msgs / total_msgs) * 100) if total_msgs else 0
    assistant_share = (100 - user_share) if total_msgs else 0

    return {
        "totals": {
            "lifetime_tokens": lifetime_tokens,
            "peak_daily_tokens": peak_daily_tokens,
            "longest_chat_seconds": longest_chat_seconds,
            "current_streak": current_streak,
            "longest_streak": longest_streak,
            "models_used": len(model_msg_counter),
            "messages": total_msgs,
            "user_messages": user_msgs,
            "assistant_messages": assistant_msgs,
            "total_chats": total_chats,
            "active_days": active_days,
        },
        "insights": {
            "average_tokens_per_chat": round(lifetime_tokens / total_chats) if total_chats else 0,
            "average_messages_per_active_day": (
                round(total_msgs / active_days, 1) if active_days else 0
            ),
            "user_message_share": user_share,
            "assistant_message_share": assistant_share,
        },
        "heatmap": heatmap,
        "weekly_heatmap": weekly_heatmap,
        "cumulative_heatmap": cumulative_heatmap,
        "top_models": [
            {
                "model_id": m,
                "messages": c,
                "total_tokens": model_token_counter.get(m, 0),
            }
            for m, c in model_msg_counter.most_common(10)
        ],
        "top_tools": [{"name": t, "count": c} for t, c in tool_counter.most_common(10)],
    }
