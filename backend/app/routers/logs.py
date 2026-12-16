"""Audit log query routes for administrators."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_admin_user
from app.models.audit import LoginLog, OperationLog
from app.models.auth import User
from app.schemas.auth import LoginLogItem, OperationLogItem

router = APIRouter()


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
