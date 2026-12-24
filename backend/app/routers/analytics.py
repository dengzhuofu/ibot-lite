"""Enterprise analytics, model/Agent usage metering, and session explorer routes."""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_admin_user, get_verified_user
from app.models.auth import GroupMember, User
from app.models.base import epoch_now
from app.models.chat import Chat, ChatMessage, Folder, ModelRecord, ModelUsageLog
from app.models.extensions import McpServer
from app.models.knowledge import FileRecord, KnowledgeBase

router = APIRouter()

UsageSourceFilter = Literal["chat", "temporary", "channel", "api"] | None

SESSION_TOKEN_RANGES: list[tuple[int, int | None]] = [
    (0, 1),
    (1, 1000),
    (1000, 10000),
    (10000, 100000),
    (100000, 1000000),
    (1000000, None),
]

_GRANULARITY_MINUTES = {
    "10m": 10,
    "hourly": 60,
    "3h": 180,
    "6h": 360,
    "daily": 1440,
}


def _apply_usage_filters(
    stmt: Any,
    *,
    start_date: int | None = None,
    end_date: int | None = None,
    group_user_ids: list[str] | None = None,
    source: str | None = None,
) -> Any:
    if start_date is not None:
        stmt = stmt.where(ModelUsageLog.created_at >= start_date)
    if end_date is not None:
        stmt = stmt.where(ModelUsageLog.created_at <= end_date)
    if source:
        stmt = stmt.where(ModelUsageLog.source == source)
    if group_user_ids is not None:
        if not group_user_ids:
            stmt = stmt.where(ModelUsageLog.id == "__empty__")
        else:
            stmt = stmt.where(ModelUsageLog.user_id.in_(group_user_ids))
    return stmt


async def _resolve_group_user_ids(db: AsyncSession, group_id: str | None) -> list[str] | None:
    if not group_id:
        return None
    rows = (
        await db.execute(select(GroupMember.user_id).where(GroupMember.group_id == group_id))
    ).scalars().all()
    return list(rows)


async def _load_model_name_map(db: AsyncSession) -> dict[str, str]:
    rows = (await db.execute(select(ModelRecord.id, ModelRecord.name))).all()
    return {mid: (name or mid) for mid, name in rows}


def _bucket_key(ts: int, granularity: str) -> str:
    dt = datetime.fromtimestamp(ts)
    if granularity == "daily":
        return dt.strftime("%Y-%m-%d")
    if granularity == "10m":
        minute = (dt.minute // 10) * 10
        return dt.replace(minute=minute, second=0, microsecond=0).strftime("%Y-%m-%d %H:%M")
    if granularity == "hourly":
        return dt.replace(minute=0, second=0, microsecond=0).strftime("%Y-%m-%d %H:%M")
    if granularity == "3h":
        hour = (dt.hour // 3) * 3
        return dt.replace(hour=hour, minute=0, second=0, microsecond=0).strftime("%Y-%m-%d %H:%M")
    if granularity == "6h":
        hour = (dt.hour // 6) * 6
        return dt.replace(hour=hour, minute=0, second=0, microsecond=0).strftime("%Y-%m-%d %H:%M")
    return dt.strftime("%Y-%m-%d")


def _enumerate_buckets(start_ts: int, end_ts: int, granularity: str) -> list[str]:
    step_min = _GRANULARITY_MINUTES.get(granularity, 1440)
    cur = datetime.fromtimestamp(start_ts)
    end = datetime.fromtimestamp(end_ts)
    if granularity == "daily":
        cur = cur.replace(hour=0, minute=0, second=0, microsecond=0)
        end = end.replace(hour=0, minute=0, second=0, microsecond=0)
    elif granularity == "10m":
        cur = cur.replace(minute=(cur.minute // 10) * 10, second=0, microsecond=0)
    elif granularity == "hourly":
        cur = cur.replace(minute=0, second=0, microsecond=0)
    elif granularity == "3h":
        cur = cur.replace(hour=(cur.hour // 3) * 3, minute=0, second=0, microsecond=0)
    elif granularity == "6h":
        cur = cur.replace(hour=(cur.hour // 6) * 6, minute=0, second=0, microsecond=0)

    keys: list[str] = []
    step = timedelta(minutes=step_min)
    # Guard against accidental massive ranges
    max_buckets = 1500
    while cur <= end and len(keys) < max_buckets:
        keys.append(cur.strftime("%Y-%m-%d") if granularity == "daily" else cur.strftime("%Y-%m-%d %H:%M"))
        cur += step
    return keys


# ---------------------------------------------------------------------------
# Admin Statistics Endpoints (ModelUsageLog-backed, includes temporary chats)
# ---------------------------------------------------------------------------


@router.get("/summary")
async def get_analytics_summary(
    start_date: int | None = Query(None),
    end_date: int | None = Query(None),
    group_id: str | None = Query(None),
    source: UsageSourceFilter = Query(None),
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    group_user_ids = await _resolve_group_user_ids(db, group_id)
    stmt = _apply_usage_filters(
        select(
            ModelUsageLog.user_id,
            ModelUsageLog.model_id,
            ModelUsageLog.chat_id,
            ModelUsageLog.source,
            ModelUsageLog.input_tokens,
            ModelUsageLog.output_tokens,
            ModelUsageLog.total_tokens,
        ),
        start_date=start_date,
        end_date=end_date,
        group_user_ids=group_user_ids,
        source=source,
    )
    rows = (await db.execute(stmt)).all()

    users_set: set[str] = set()
    models_set: set[str] = set()
    chats_set: set[str] = set()
    temp_calls = 0
    in_tok = 0
    out_tok = 0
    tot_tok = 0

    for uid, mid, cid, src, itok, otok, ttok in rows:
        if uid:
            users_set.add(uid)
        if mid:
            models_set.add(mid)
        if cid:
            chats_set.add(cid)
        if src == "temporary":
            temp_calls += 1
        in_tok += int(itok or 0)
        out_tok += int(otok or 0)
        tot_tok += int(ttok or 0)

    return {
        "total_messages": len(rows),
        "total_chats": len(chats_set),
        "total_models": len(models_set),
        "total_users": len(users_set),
        "total_temporary_calls": temp_calls,
        "total_input_tokens": in_tok,
        "total_output_tokens": out_tok,
        "total_tokens": tot_tok,
    }


@router.get("/models")
async def get_model_analytics(
    start_date: int | None = Query(None),
    end_date: int | None = Query(None),
    group_id: str | None = Query(None),
    source: UsageSourceFilter = Query(None),
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    group_user_ids = await _resolve_group_user_ids(db, group_id)
    name_map = await _load_model_name_map(db)
    stmt = _apply_usage_filters(
        select(
            ModelUsageLog.model_id,
            ModelUsageLog.user_id,
            ModelUsageLog.chat_id,
            ModelUsageLog.source,
            ModelUsageLog.input_tokens,
            ModelUsageLog.output_tokens,
            ModelUsageLog.total_tokens,
        ),
        start_date=start_date,
        end_date=end_date,
        group_user_ids=group_user_ids,
        source=source,
    )
    rows = (await db.execute(stmt)).all()

    agg: dict[str, dict[str, Any]] = {}
    for mid, uid, cid, src, itok, otok, ttok in rows:
        entry = agg.get(mid)
        if entry is None:
            entry = {
                "model_id": mid,
                "name": name_map.get(mid, mid),
                "count": 0,
                "users": set(),
                "chats": set(),
                "temporary_count": 0,
                "input_tokens": 0,
                "output_tokens": 0,
                "total_tokens": 0,
            }
            agg[mid] = entry
        entry["count"] += 1
        if uid:
            entry["users"].add(uid)
        if cid:
            entry["chats"].add(cid)
        if src == "temporary":
            entry["temporary_count"] += 1
        entry["input_tokens"] += int(itok or 0)
        entry["output_tokens"] += int(otok or 0)
        entry["total_tokens"] += int(ttok or 0)

    models_list = [
        {
            "model_id": e["model_id"],
            "name": e["name"],
            "count": e["count"],
            "unique_users": len(e["users"]),
            "unique_chats": len(e["chats"]),
            "temporary_count": e["temporary_count"],
            "input_tokens": e["input_tokens"],
            "output_tokens": e["output_tokens"],
            "total_tokens": e["total_tokens"],
        }
        for e in agg.values()
    ]
    models_list.sort(key=lambda x: (-x["total_tokens"], -x["count"], x["model_id"]))
    return {"models": models_list}


@router.get("/users")
async def get_user_analytics(
    start_date: int | None = Query(None),
    end_date: int | None = Query(None),
    limit: int = Query(500, ge=1, le=2000),
    group_id: str | None = Query(None),
    metric: Literal["messages", "tokens"] = Query("tokens"),
    source: UsageSourceFilter = Query(None),
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    group_user_ids = await _resolve_group_user_ids(db, group_id)
    stmt = _apply_usage_filters(
        select(
            ModelUsageLog.user_id,
            ModelUsageLog.source,
            ModelUsageLog.input_tokens,
            ModelUsageLog.output_tokens,
            ModelUsageLog.total_tokens,
        ),
        start_date=start_date,
        end_date=end_date,
        group_user_ids=group_user_ids,
        source=source,
    )
    rows = (await db.execute(stmt)).all()

    agg: dict[str | None, dict[str, Any]] = {}
    for uid, src, itok, otok, ttok in rows:
        entry = agg.get(uid)
        if entry is None:
            entry = {
                "user_id": uid,
                "count": 0,
                "temporary_count": 0,
                "input_tokens": 0,
                "output_tokens": 0,
                "total_tokens": 0,
            }
            agg[uid] = entry
        entry["count"] += 1
        if src == "temporary":
            entry["temporary_count"] += 1
        entry["input_tokens"] += int(itok or 0)
        entry["output_tokens"] += int(otok or 0)
        entry["total_tokens"] += int(ttok or 0)

    user_ids = [uid for uid in agg if uid]
    user_map: dict[str, tuple[str, str, str | None]] = {}
    if user_ids:
        urows = (
            await db.execute(
                select(User.id, User.name, User.email, User.profile_image_url).where(
                    User.id.in_(user_ids)
                )
            )
        ).all()
        user_map = {uid: (name, email, avatar) for uid, name, email, avatar in urows}

    users_list = []
    for uid, e in agg.items():
        name, email, avatar = user_map.get(uid or "", (None, None, None))
        users_list.append(
            {
                "user_id": uid,
                "name": name,
                "email": email,
                "profile_image_url": avatar,
                "count": e["count"],
                "temporary_count": e["temporary_count"],
                "input_tokens": e["input_tokens"],
                "output_tokens": e["output_tokens"],
                "total_tokens": e["total_tokens"],
            }
        )

    if metric == "messages":
        users_list.sort(key=lambda x: (-x["count"], -x["total_tokens"]))
    else:
        users_list.sort(key=lambda x: (-x["total_tokens"], -x["count"]))

    return {"users": users_list[:limit]}


@router.get("/daily")
async def get_daily_stats(
    start_date: int | None = Query(None),
    end_date: int | None = Query(None),
    group_id: str | None = Query(None),
    source: UsageSourceFilter = Query(None),
    granularity: Literal["10m", "hourly", "3h", "6h", "daily"] = Query("daily"),
    metric: Literal["messages", "tokens"] = Query("tokens"),
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    group_user_ids = await _resolve_group_user_ids(db, group_id)
    stmt = _apply_usage_filters(
        select(
            ModelUsageLog.model_id,
            ModelUsageLog.total_tokens,
            ModelUsageLog.created_at,
        ),
        start_date=start_date,
        end_date=end_date,
        group_user_ids=group_user_ids,
        source=source,
    )
    rows = (await db.execute(stmt)).all()

    buckets: dict[str, dict[str, int]] = {}
    if start_date is not None and end_date is not None and start_date <= end_date:
        for bkey in _enumerate_buckets(start_date, end_date, granularity):
            buckets[bkey] = {}

    for mid, ttok, ts in rows:
        bkey = _bucket_key(int(ts or 0), granularity)
        bmap = buckets.setdefault(bkey, {})
        delta = int(ttok or 0) if metric == "tokens" else 1
        bmap[mid] = bmap.get(mid, 0) + delta

    data = [{"date": d, "models": m} for d, m in sorted(buckets.items())]
    return {"data": data}


@router.get("/models/{model_id:path}/users")
async def get_model_user_breakdown(
    model_id: str,
    start_date: int | None = Query(None),
    end_date: int | None = Query(None),
    group_id: str | None = Query(None),
    source: UsageSourceFilter = Query(None),
    metric: Literal["messages", "tokens"] = Query("tokens"),
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    group_user_ids = await _resolve_group_user_ids(db, group_id)
    stmt = _apply_usage_filters(
        select(
            ModelUsageLog.user_id,
            ModelUsageLog.chat_id,
            ModelUsageLog.source,
            ModelUsageLog.input_tokens,
            ModelUsageLog.output_tokens,
            ModelUsageLog.total_tokens,
            ModelUsageLog.created_at,
        ).where(ModelUsageLog.model_id == model_id),
        start_date=start_date,
        end_date=end_date,
        group_user_ids=group_user_ids,
        source=source,
    )
    rows = (await db.execute(stmt)).all()

    agg: dict[str | None, dict[str, Any]] = {}
    total_calls = 0
    total_temp = 0
    total_in = 0
    total_out = 0
    total_tok = 0

    for uid, cid, src, itok, otok, ttok, ts in rows:
        total_calls += 1
        if src == "temporary":
            total_temp += 1
        it = int(itok or 0)
        ot = int(otok or 0)
        tt = int(ttok or 0)
        total_in += it
        total_out += ot
        total_tok += tt

        e = agg.get(uid)
        if e is None:
            e = {
                "user_id": uid,
                "count": 0,
                "chat_count": 0,
                "temporary_count": 0,
                "chats": set(),
                "input_tokens": 0,
                "output_tokens": 0,
                "total_tokens": 0,
                "last_used_at": 0,
            }
            agg[uid] = e
        e["count"] += 1
        if src == "temporary":
            e["temporary_count"] += 1
        elif src == "chat":
            e["chat_count"] += 1
        if cid:
            e["chats"].add(cid)
        e["input_tokens"] += it
        e["output_tokens"] += ot
        e["total_tokens"] += tt
        if ts and int(ts) > e["last_used_at"]:
            e["last_used_at"] = int(ts)

    user_ids = [uid for uid in agg if uid]
    user_map: dict[str, tuple[str, str, str | None]] = {}
    if user_ids:
        urows = (
            await db.execute(
                select(User.id, User.name, User.email, User.profile_image_url).where(
                    User.id.in_(user_ids)
                )
            )
        ).all()
        user_map = {uid: (name, email, avatar) for uid, name, email, avatar in urows}

    users_list = []
    for uid, e in agg.items():
        name, email, avatar = user_map.get(uid or "", (None, None, None))
        users_list.append(
            {
                "user_id": uid,
                "name": name,
                "email": email,
                "profile_image_url": avatar,
                "count": e["count"],
                "chat_count": e["chat_count"],
                "temporary_count": e["temporary_count"],
                "unique_chats": len(e["chats"]),
                "input_tokens": e["input_tokens"],
                "output_tokens": e["output_tokens"],
                "total_tokens": e["total_tokens"],
                "last_used_at": e["last_used_at"] or None,
            }
        )

    if metric == "messages":
        users_list.sort(key=lambda x: (-x["count"], -x["total_tokens"]))
    else:
        users_list.sort(key=lambda x: (-x["total_tokens"], -x["count"]))

    return {
        "model_id": model_id,
        "users": users_list,
        "total": len(users_list),
        "total_calls": total_calls,
        "total_temporary_calls": total_temp,
        "total_input_tokens": total_in,
        "total_output_tokens": total_out,
        "total_tokens": total_tok,
    }


@router.get("/users/{user_id}/models")
async def get_user_model_breakdown(
    user_id: str,
    start_date: int | None = Query(None),
    end_date: int | None = Query(None),
    source: UsageSourceFilter = Query(None),
    metric: Literal["messages", "tokens"] = Query("tokens"),
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    name_map = await _load_model_name_map(db)
    base_stmt = select(
        ModelUsageLog.model_id,
        ModelUsageLog.chat_id,
        ModelUsageLog.source,
        ModelUsageLog.input_tokens,
        ModelUsageLog.output_tokens,
        ModelUsageLog.total_tokens,
        ModelUsageLog.created_at,
    )
    if user_id == "__anonymous__":
        base_stmt = base_stmt.where(ModelUsageLog.user_id.is_(None))
    else:
        base_stmt = base_stmt.where(ModelUsageLog.user_id == user_id)

    stmt = _apply_usage_filters(
        base_stmt,
        start_date=start_date,
        end_date=end_date,
        source=source,
    )
    rows = (await db.execute(stmt)).all()

    agg: dict[str, dict[str, Any]] = {}
    total_calls = 0
    total_temp = 0
    total_in = 0
    total_out = 0
    total_tok = 0

    for mid, cid, src, itok, otok, ttok, ts in rows:
        total_calls += 1
        if src == "temporary":
            total_temp += 1
        it = int(itok or 0)
        ot = int(otok or 0)
        tt = int(ttok or 0)
        total_in += it
        total_out += ot
        total_tok += tt

        e = agg.get(mid)
        if e is None:
            e = {
                "model_id": mid,
                "name": name_map.get(mid, mid),
                "count": 0,
                "chat_count": 0,
                "temporary_count": 0,
                "chats": set(),
                "input_tokens": 0,
                "output_tokens": 0,
                "total_tokens": 0,
                "last_used_at": 0,
            }
            agg[mid] = e
        e["count"] += 1
        if src == "temporary":
            e["temporary_count"] += 1
        elif src == "chat":
            e["chat_count"] += 1
        if cid:
            e["chats"].add(cid)
        e["input_tokens"] += it
        e["output_tokens"] += ot
        e["total_tokens"] += tt
        if ts and int(ts) > e["last_used_at"]:
            e["last_used_at"] = int(ts)

    models_list = [
        {
            "model_id": e["model_id"],
            "name": e["name"],
            "count": e["count"],
            "chat_count": e["chat_count"],
            "temporary_count": e["temporary_count"],
            "unique_chats": len(e["chats"]),
            "input_tokens": e["input_tokens"],
            "output_tokens": e["output_tokens"],
            "total_tokens": e["total_tokens"],
            "last_used_at": e["last_used_at"] or None,
        }
        for e in agg.values()
    ]

    if metric == "messages":
        models_list.sort(key=lambda x: (-x["count"], -x["total_tokens"]))
    else:
        models_list.sort(key=lambda x: (-x["total_tokens"], -x["count"]))

    return {
        "user_id": None if user_id == "__anonymous__" else user_id,
        "models": models_list,
        "total": len(models_list),
        "total_calls": total_calls,
        "total_temporary_calls": total_temp,
        "total_input_tokens": total_in,
        "total_output_tokens": total_out,
        "total_tokens": total_tok,
    }


# ---------------------------------------------------------------------------
# Admin Sessions Explorer Endpoints
# ---------------------------------------------------------------------------


@router.get("/sessions")
async def list_analytics_sessions(
    start_date: int | None = Query(None),
    end_date: int | None = Query(None),
    group_id: str | None = Query(None),
    query: str = Query(""),
    model_id: str = Query(""),
    order_by: Literal["title", "user", "recent", "responses", "tokens", "errors", "duration"] = Query("tokens"),
    direction: Literal["asc", "desc"] = Query("desc"),
    token_min: int | None = Query(None),
    token_max: int | None = Query(None),
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=200),
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    group_user_ids = await _resolve_group_user_ids(db, group_id)

    msg_stmt = select(
        ChatMessage.chat_id,
        ChatMessage.role,
        ChatMessage.model_id,
        ChatMessage.usage,
        ChatMessage.content,
        ChatMessage.created_at,
    )
    if start_date is not None:
        msg_stmt = msg_stmt.where(ChatMessage.created_at >= start_date)
    if end_date is not None:
        msg_stmt = msg_stmt.where(ChatMessage.created_at <= end_date)
    msg_rows = (await db.execute(msg_stmt)).all()

    if not msg_rows:
        return {
            "items": [],
            "total": 0,
            "has_more": False,
            "overview": {
                "sessions": 0,
                "prompts": 0,
                "responses": 0,
                "tokens": 0,
                "errors": 0,
                "recorded_responses": 0,
                "complete_responses": 0,
                "max_tokens": 0,
                "token_distribution": [0] * len(SESSION_TOKEN_RANGES),
            },
        }

    chat_ids = list({cid for cid, *_ in msg_rows})
    chat_stmt = select(
        Chat.id,
        Chat.title,
        Chat.user_id,
        Chat.folder_id,
        Chat.model_id,
        Chat.created_at,
        Chat.updated_at,
    ).where(Chat.id.in_(chat_ids))
    if group_user_ids is not None:
        if not group_user_ids:
            chat_stmt = chat_stmt.where(Chat.id == "__empty__")
        else:
            chat_stmt = chat_stmt.where(Chat.user_id.in_(group_user_ids))
    chat_rows = (await db.execute(chat_stmt)).all()
    chat_map = {r[0]: r for r in chat_rows}

    user_ids = list({r[2] for r in chat_rows if r[2]})
    folder_ids = list({r[3] for r in chat_rows if r[3]})

    user_map: dict[str, tuple[str, str, str | None]] = {}
    if user_ids:
        urows = (
            await db.execute(
                select(User.id, User.name, User.email, User.profile_image_url).where(
                    User.id.in_(user_ids)
                )
            )
        ).all()
        user_map = {uid: (name, email, avatar) for uid, name, email, avatar in urows}

    folder_map: dict[str, str] = {}
    if folder_ids:
        frows = (await db.execute(select(Folder.id, Folder.name).where(Folder.id.in_(folder_ids)))).all()
        folder_map = {fid: fname for fid, fname in frows}

    # Aggregate messages per chat
    per_chat: dict[str, dict[str, Any]] = {}
    for cid, role, mid, usage, content, created_at in msg_rows:
        if cid not in chat_map:
            continue
        acc = per_chat.get(cid)
        if acc is None:
            c_id, c_title, c_uid, c_fid, c_mid, c_cat, c_uat = chat_map[cid]
            uname, uemail, uavatar = user_map.get(c_uid or "", (None, None, None))
            acc = {
                "id": c_id,
                "title": c_title or "",
                "user_id": c_uid,
                "user_name": uname or uemail,
                "profile_image_url": uavatar,
                "folder_name": folder_map.get(c_fid or "", None),
                "prompts": 0,
                "responses": 0,
                "recorded_responses": 0,
                "complete_responses": 0,
                "tokens": 0,
                "errors": 0,
                "models": Counter(),
                "min_ts": None,
                "max_ts": None,
                "default_model": c_mid,
            }
            per_chat[cid] = acc

        ts = int(created_at or 0)
        if ts > 0:
            if acc["min_ts"] is None or ts < acc["min_ts"]:
                acc["min_ts"] = ts
            if acc["max_ts"] is None or ts > acc["max_ts"]:
                acc["max_ts"] = ts

        if role == "user":
            acc["prompts"] += 1
        elif role == "assistant":
            acc["responses"] += 1
            eff_mid = mid or acc["default_model"]
            if eff_mid:
                acc["models"][eff_mid] += 1
            if isinstance(content, str) and content.startswith("[Error:"):
                acc["errors"] += 1
            if isinstance(usage, dict):
                p = int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
                c = int(usage.get("completion_tokens") or usage.get("output_tokens") or 0)
                t = int(usage.get("total_tokens") or 0) or (p + c)
                if t > 0 or p > 0 or c > 0:
                    acc["recorded_responses"] += 1
                    acc["complete_responses"] += 1
                    acc["tokens"] += t

    # Filter by search query & model_id first (overview covers this filtered scope)
    q_norm = query.strip().lower()
    scoped_sessions: list[dict[str, Any]] = []
    for acc in per_chat.values():
        if model_id and model_id not in acc["models"]:
            continue
        if q_norm:
            haystack = " ".join(
                [
                    acc["title"] or "",
                    acc["user_name"] or "",
                    acc["folder_name"] or "",
                ]
            ).lower()
            if q_norm not in haystack:
                continue

        top_model = acc["models"].most_common(1)[0][0] if acc["models"] else acc["default_model"]
        span_sec = (
            max(0, acc["max_ts"] - acc["min_ts"])
            if acc["min_ts"] is not None and acc["max_ts"] is not None
            else None
        )
        scoped_sessions.append(
            {
                "id": acc["id"],
                "title": acc["title"],
                "user_id": acc["user_id"],
                "user_name": acc["user_name"],
                "profile_image_url": acc["profile_image_url"],
                "folder_name": acc["folder_name"],
                "prompts": acc["prompts"],
                "responses": acc["responses"],
                "recorded_responses": acc["recorded_responses"],
                "complete_responses": acc["complete_responses"],
                "tokens": acc["tokens"],
                "errors": acc["errors"],
                "started_at": acc["min_ts"],
                "last_active": acc["max_ts"],
                "span_seconds": span_sec,
                "model_id": top_model,
                "model_count": len(acc["models"]),
            }
        )

    # Compute overview & token distribution before applying token_min/token_max filter
    dist = [0] * len(SESSION_TOKEN_RANGES)
    tot_prompts = 0
    tot_responses = 0
    tot_tokens = 0
    tot_errors = 0
    tot_rec = 0
    tot_comp = 0
    max_tok = 0

    for s in scoped_sessions:
        tot_prompts += s["prompts"]
        tot_responses += s["responses"]
        tot_tokens += s["tokens"]
        tot_errors += s["errors"]
        tot_rec += s["recorded_responses"]
        tot_comp += s["complete_responses"]
        if s["tokens"] > max_tok:
            max_tok = s["tokens"]
        if s["recorded_responses"] > 0:
            tok = s["tokens"]
            for idx, (lo, hi) in enumerate(SESSION_TOKEN_RANGES):
                if tok >= lo and (hi is None or tok < hi):
                    dist[idx] += 1
                    break

    overview = {
        "sessions": len(scoped_sessions),
        "prompts": tot_prompts,
        "responses": tot_responses,
        "tokens": tot_tokens,
        "errors": tot_errors,
        "recorded_responses": tot_rec,
        "complete_responses": tot_comp,
        "max_tokens": max_tok,
        "token_distribution": dist,
    }

    # Apply optional token range filter
    filtered = scoped_sessions
    if token_min is not None or token_max is not None:
        filtered = [
            s
            for s in scoped_sessions
            if s["recorded_responses"] > 0
            and (token_min is None or s["tokens"] >= token_min)
            and (token_max is None or s["tokens"] < token_max)
        ]

    # Sort
    rev = direction == "desc"
    if order_by == "title":
        filtered.sort(key=lambda s: (s["title"] or "").lower(), reverse=rev)
    elif order_by == "user":
        filtered.sort(key=lambda s: (s["user_name"] or "").lower(), reverse=rev)
    elif order_by == "recent":
        filtered.sort(key=lambda s: s["last_active"] or 0, reverse=rev)
    elif order_by == "responses":
        filtered.sort(key=lambda s: s["responses"], reverse=rev)
    elif order_by == "errors":
        filtered.sort(key=lambda s: s["errors"], reverse=rev)
    elif order_by == "duration":
        filtered.sort(key=lambda s: s["span_seconds"] or 0, reverse=rev)
    else:
        filtered.sort(key=lambda s: (s["tokens"], s["responses"]), reverse=rev)

    total_filtered = len(filtered)
    page_items = filtered[skip : skip + limit]
    return {
        "items": page_items,
        "total": total_filtered,
        "has_more": skip + limit < total_filtered,
        "overview": overview,
    }


@router.get("/sessions/{chat_id}")
async def get_analytics_session_detail(
    chat_id: str,
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    chat = (await db.execute(select(Chat).where(Chat.id == chat_id))).scalar_one_or_none()
    if chat is None:
        raise HTTPException(status_code=404, detail="Session not found.")

    user = (
        await db.execute(select(User).where(User.id == chat.user_id))
    ).scalar_one_or_none()
    name_map = await _load_model_name_map(db)
    msgs = (
        await db.execute(
            select(ChatMessage)
            .where(ChatMessage.chat_id == chat_id)
            .order_by(ChatMessage.created_at.asc())
        )
    ).scalars().all()

    prompts = 0
    responses = 0
    total_tokens = 0
    trace_items = []
    for m in msgs:
        if m.role == "user":
            prompts += 1
        elif m.role == "assistant":
            responses += 1
            u = m.usage if isinstance(m.usage, dict) else {}
            in_t = int(u.get("prompt_tokens") or u.get("input_tokens") or 0)
            out_t = int(u.get("completion_tokens") or u.get("output_tokens") or 0)
            tot_t = int(u.get("total_tokens") or 0) or (in_t + out_t)
            total_tokens += tot_t
            mid = m.model_id or chat.model_id
            tools_used = []
            if isinstance(m.tool_calls, list):
                for tc in m.tool_calls:
                    if isinstance(tc, dict):
                        tname = tc.get("name") or (tc.get("function") or {}).get("name")
                        if tname:
                            tools_used.append(
                                {
                                    "name": str(tname),
                                    "status": tc.get("status") or "completed",
                                }
                            )
            trace_items.append(
                {
                    "id": m.id,
                    "model_id": mid,
                    "model_name": name_map.get(mid or "", mid or "-"),
                    "input_tokens": in_t,
                    "output_tokens": out_t,
                    "total_tokens": tot_t,
                    "model_time_ms": u.get("model_time_ms"),
                    "tool_calls": tools_used,
                    "is_error": isinstance(m.content, str) and m.content.startswith("[Error:"),
                    "created_at": m.created_at,
                }
            )

    return {
        "session": {
            "id": chat.id,
            "title": chat.title,
            "user_id": chat.user_id,
            "user_name": (user.name or user.email) if user else None,
            "profile_image_url": user.profile_image_url if user else None,
            "prompts": prompts,
            "responses": responses,
            "tokens": total_tokens,
            "started_at": msgs[0].created_at if msgs else chat.created_at,
            "last_active": msgs[-1].created_at if msgs else chat.updated_at,
        },
        "items": trace_items,
    }


# ---------------------------------------------------------------------------
# Legacy Overview & Personal Usage Endpoints (kept backward-compatible)
# ---------------------------------------------------------------------------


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
    total_messages = (await db.execute(select(func.count(ModelUsageLog.id)))).scalar_one() or 0
    total_files = (await db.execute(select(func.count(FileRecord.id)))).scalar_one() or 0
    total_kbs = (await db.execute(select(func.count(KnowledgeBase.id)))).scalar_one() or 0
    total_mcps = (await db.execute(select(func.count(McpServer.id)))).scalar_one() or 0

    log_rows = (
        await db.execute(
            select(
                ModelUsageLog.model_id,
                ModelUsageLog.input_tokens,
                ModelUsageLog.output_tokens,
                ModelUsageLog.total_tokens,
                ModelUsageLog.created_at,
                ModelUsageLog.chat_id,
            ).where(ModelUsageLog.created_at >= fourteen_days_ago)
        )
    ).all()

    prompt_tokens = 0
    completion_tokens = 0
    total_tokens = 0
    model_counter: Counter[str] = Counter()
    daily_msgs: dict[str, int] = defaultdict(int)
    daily_chats: dict[str, set[str]] = defaultdict(set)

    for model_id, in_t, out_t, tot_t, created_at, chat_id in log_rows:
        if model_id:
            model_counter[model_id] += 1
        prompt_tokens += int(in_t or 0)
        completion_tokens += int(out_t or 0)
        total_tokens += int(tot_t or 0)
        day_key = datetime.fromtimestamp(created_at, tz=timezone.utc).strftime("%m-%d")
        daily_msgs[day_key] += 1
        if chat_id:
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
    chat_bounds: dict[str, list[int]] = {}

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

    # Also fold temporary-chat metering logs (no message content stored) into personal usage stats
    temp_logs = (
        await db.execute(
            select(
                ModelUsageLog.model_id,
                ModelUsageLog.chat_id,
                ModelUsageLog.total_tokens,
                ModelUsageLog.created_at,
            ).where(ModelUsageLog.user_id == user.id, ModelUsageLog.source == "temporary")
        )
    ).all()
    for mid, cid, ttok, created_at in temp_logs:
        tok = int(ttok or 0)
        assistant_msgs += 1
        lifetime_tokens += tok
        if mid:
            model_msg_counter[mid] += 1
            model_token_counter[mid] += tok
        ts = int(created_at or 0)
        if ts > 0:
            day_iso = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
            all_active_days.add(day_iso)
            if day_iso in day_msgs:
                day_msgs[day_iso] += 1
                day_tokens[day_iso] += tok
                if cid:
                    day_chats[day_iso].add(cid)
                if mid:
                    day_models[day_iso][mid] += 1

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
