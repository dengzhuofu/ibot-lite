"""Enterprise Audit & Operation Log query, stats, CSV export, and batch delete routes."""

from __future__ import annotations

import csv
import io
import json
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_operation_log
from app.core.database import get_db
from app.core.security import get_admin_user
from app.models.audit import LoginLog, OperationLog
from app.models.auth import User
from app.schemas.auth import LoginLogItem, OperationLogItem

router = APIRouter()

CATEGORIES = ("auth", "create", "update", "delete", "import_export", "system")


def _normalize_category(category: str | None, action: str | None, module: str | None) -> str:
    c = (category or "").strip().lower()
    a = (action or "").strip().lower()
    m = (module or "").strip().lower()
    if c in CATEGORIES:
        return c
    if m == "auth" or "login" in a or "signin" in a or "signout" in a or "mfa" in a or "sso" in a:
        return "auth"
    if any(k in a for k in ("export", "import", "download", "backup")):
        return "import_export"
    if any(k in a for k in ("delete", "remove", "purge", "revoke")):
        return "delete"
    if any(k in a for k in ("create", "add", "signup", "upload", "clone")):
        return "create"
    if any(k in a for k in ("update", "edit", "patch", "toggle", "promote", "accept", "member")):
        return "update"
    return "system"


def _serialize_op_entry(r: OperationLog, user_map: dict[str, User]) -> dict[str, Any]:
    u = user_map.get(r.user_id) if r.user_id else None
    cat = _normalize_category(r.category, r.action, r.module)
    detail_dict = r.detail if isinstance(r.detail, dict) else {}
    return {
        "id": f"op:{r.id}",
        "raw_id": r.id,
        "source": "operation",
        "user_id": r.user_id,
        "user_name": u.name if u else (r.user_email.split("@")[0] if r.user_email else "System"),
        "user_email": r.user_email or (u.email if u else None),
        "user_role": u.role if u else None,
        "category": cat,
        "module": r.module or "other",
        "action": r.action,
        "summary": r.summary or r.action,
        "auth_method": detail_dict.get("auth_method") if isinstance(detail_dict, dict) else None,
        "target_type": r.target_type,
        "target_id": r.target_id,
        "status": "success" if r.status == "success" else "failure",
        "status_code": r.status_code,
        "ip_address": r.ip_address,
        "user_agent": detail_dict.get("user_agent") if isinstance(detail_dict, dict) else None,
        "detail": detail_dict,
        "created_at": r.created_at,
    }


def _serialize_login_entry(r: LoginLog, user_map: dict[str, User]) -> dict[str, Any]:
    u = user_map.get(r.user_id) if r.user_id else None
    ok = r.status in ("success", "mfa_required")
    summary = (
        f"User signed in via {r.auth_method}"
        if r.status == "success"
        else f"MFA verification required ({r.auth_method})"
        if r.status == "mfa_required"
        else f"Sign-in failed ({r.reason or r.auth_method})"
    )
    return {
        "id": f"login:{r.id}",
        "raw_id": r.id,
        "source": "login",
        "user_id": r.user_id,
        "user_name": u.name if u else (r.email.split("@")[0] if r.email else "Anonymous"),
        "user_email": r.email or (u.email if u else None),
        "user_role": u.role if u else None,
        "category": "auth",
        "module": "auth",
        "action": f"auth.{r.status}",
        "summary": summary,
        "auth_method": r.auth_method,
        "target_type": "user",
        "target_id": r.user_id,
        "status": "success" if ok else "failure",
        "status_code": 200 if ok else 401,
        "ip_address": r.ip_address,
        "user_agent": r.user_agent,
        "detail": {
            "auth_method": r.auth_method,
            "login_status": r.status,
            "reason": r.reason,
            "user_agent": r.user_agent,
        },
        "created_at": r.created_at,
    }


async def _load_unified_entries(
    db: AsyncSession,
    *,
    module: str | None = None,
    status_filter: str | None = None,
    q: str | None = None,
    start_time: int | None = None,
) -> list[dict[str, Any]]:
    op_stmt = select(OperationLog).order_by(OperationLog.created_at.desc()).limit(2000)
    ll_stmt = select(LoginLog).order_by(LoginLog.created_at.desc()).limit(2000)
    if start_time:
        op_stmt = op_stmt.where(OperationLog.created_at >= start_time)
        ll_stmt = ll_stmt.where(LoginLog.created_at >= start_time)

    op_rows = (await db.execute(op_stmt)).scalars().all()
    ll_rows = (await db.execute(ll_stmt)).scalars().all()

    uids = list(
        {
            *(r.user_id for r in op_rows if r.user_id),
            *(r.user_id for r in ll_rows if r.user_id),
        }
    )
    user_map: dict[str, User] = {}
    if uids:
        u_rows = (await db.execute(select(User).where(User.id.in_(uids)))).scalars().all()
        user_map = {u.id: u for u in u_rows}

    merged = [_serialize_op_entry(r, user_map) for r in op_rows] + [
        _serialize_login_entry(r, user_map) for r in ll_rows
    ]
    merged.sort(key=lambda item: item["created_at"], reverse=True)

    mod_f = (module or "").strip().lower()
    st_f = (status_filter or "").strip().lower()
    q_f = (q or "").strip().lower()

    out: list[dict[str, Any]] = []
    for item in merged:
        if mod_f and mod_f != "all" and (item["module"] or "").lower() != mod_f:
            continue
        if st_f and st_f != "all" and item["status"] != st_f:
            continue
        if q_f:
            hay = " ".join(
                str(x or "")
                for x in (
                    item["user_name"],
                    item["user_email"],
                    item["action"],
                    item["summary"],
                    item["module"],
                    item["target_id"],
                    item["ip_address"],
                    item["auth_method"],
                )
            ).lower()
            if q_f not in hay:
                continue
        out.append(item)
    return out


class LogBatchIdsPayload(BaseModel):
    ids: list[str] = Field(default_factory=list)
    category: str | None = None
    module: str | None = None
    status: str | None = None
    q: str | None = None
    start_time: int | None = None


@router.get("/entries")
async def list_unified_logs(
    category: str = Query(default="all"),
    module: str = Query(default="all"),
    status_filter: str = Query(default="all", alias="status"),
    q: str = Query(default="", max_length=200),
    start_time: int | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=10, ge=1, le=100),
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    shared_entries = await _load_unified_entries(
        db,
        module=module,
        status_filter=status_filter,
        q=q,
        start_time=start_time,
    )
    cat_counts: dict[str, int] = {c: 0 for c in CATEGORIES}
    mod_set: set[str] = set()
    for item in shared_entries:
        cat_counts[item["category"]] = cat_counts.get(item["category"], 0) + 1
        if item["module"]:
            mod_set.add(item["module"])

    cat_f = (category or "all").strip().lower()
    filtered = (
        shared_entries
        if cat_f in ("", "all")
        else [item for item in shared_entries if item["category"] == cat_f]
    )
    total = len(filtered)
    start_idx = (page - 1) * limit
    page_items = filtered[start_idx : start_idx + limit]

    return {
        "items": page_items,
        "total": total,
        "page": page,
        "limit": limit,
        "stats": {
            "total": len(shared_entries),
            "categories": cat_counts,
            "modules": sorted(mod_set),
        },
    }


@router.post("/export")
async def export_logs_csv(
    body: LogBatchIdsPayload,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    entries = await _load_unified_entries(
        db,
        module=body.module,
        status_filter=body.status,
        q=body.q,
        start_time=body.start_time,
    )
    if body.category and body.category != "all":
        entries = [e for e in entries if e["category"] == body.category]
    if body.ids:
        id_set = set(body.ids)
        entries = [e for e in entries if e["id"] in id_set]

    buf = io.StringIO()
    buf.write("\ufeff")  # UTF-8 BOM for Excel compatibility
    writer = csv.writer(buf)
    writer.writerow(
        [
            "Time",
            "Operator",
            "Email",
            "Role",
            "Category",
            "Module",
            "Action",
            "Summary",
            "Auth Method",
            "Target Type",
            "Target ID",
            "Status",
            "Status Code",
            "IP Address",
            "Detail",
        ]
    )
    for item in entries:
        ts_str = (
            datetime.fromtimestamp(item["created_at"]).strftime("%Y-%m-%d %H:%M:%S")
            if item["created_at"]
            else ""
        )
        writer.writerow(
            [
                ts_str,
                item["user_name"] or "",
                item["user_email"] or "",
                item["user_role"] or "",
                item["category"],
                item["module"],
                item["action"],
                item["summary"],
                item["auth_method"] or "",
                item["target_type"] or "",
                item["target_id"] or "",
                item["status"],
                item["status_code"],
                item["ip_address"] or "",
                json.dumps(item["detail"] or {}, ensure_ascii=False),
            ]
        )

    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="import_export",
        module="logs",
        action="logs.export_csv",
        summary=f"Exported {len(entries)} audit log entries to CSV",
    )
    await db.commit()

    csv_bytes = buf.getvalue().encode("utf-8")
    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="ibot-audit-logs.csv"'},
    )


@router.post("/delete")
async def delete_selected_logs(
    body: LogBatchIdsPayload,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    op_ids = [x[3:] for x in body.ids if x.startswith("op:")]
    login_ids = [x[6:] for x in body.ids if x.startswith("login:")]
    deleted = 0
    if op_ids:
        res = await db.execute(delete(OperationLog).where(OperationLog.id.in_(op_ids)))
        deleted += res.rowcount or 0
    if login_ids:
        res = await db.execute(delete(LoginLog).where(LoginLog.id.in_(login_ids)))
        deleted += res.rowcount or 0

    if deleted > 0:
        await record_operation_log(
            db,
            request=request,
            user_id=admin.id,
            user_email=admin.email,
            category="delete",
            module="logs",
            action="logs.delete",
            summary=f"Deleted {deleted} audit log entries",
            detail={"deleted": deleted},
        )
    await db.commit()
    return {"deleted": deleted}


@router.get("/login", response_model=list[LoginLogItem])
async def list_login_logs(
    email: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(LoginLog)
    if email:
        stmt = stmt.where(LoginLog.email.ilike(f"%{email.strip()}%"))
    if status_filter:
        stmt = stmt.where(LoginLog.status == status_filter)
    stmt = stmt.order_by(LoginLog.created_at.desc()).offset(skip).limit(limit)
    rows = (await db.execute(stmt)).scalars().all()
    return [LoginLogItem.model_validate(r) for r in rows]


@router.get("/operations", response_model=list[OperationLogItem])
async def list_operation_logs(
    module: str | None = Query(default=None),
    action: str | None = Query(default=None),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(OperationLog)
    if module:
        stmt = stmt.where(OperationLog.module == module)
    if action:
        stmt = stmt.where(OperationLog.action == action)
    stmt = stmt.order_by(OperationLog.created_at.desc()).offset(skip).limit(limit)
    rows = (await db.execute(stmt)).scalars().all()
    return [OperationLogItem.model_validate(r) for r in rows]
