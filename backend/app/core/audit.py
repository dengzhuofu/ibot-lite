"""Audit logging helpers for login and operation trails."""

from __future__ import annotations

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import get_client_ip
from app.models.audit import LoginLog, OperationLog
from app.models.base import epoch_now


async def record_login_log(
    db: AsyncSession,
    *,
    request: Request | None = None,
    user_id: str | None = None,
    email: str | None = None,
    auth_method: str = "local",
    status: str = "success",
    reason: str | None = None,
) -> LoginLog:
    entry = LoginLog(
        user_id=user_id,
        email=email,
        auth_method=auth_method,
        status=status,
        reason=reason,
        ip_address=get_client_ip(request) if request else None,
        user_agent=(request.headers.get("user-agent", "")[:512] if request else None),
        created_at=epoch_now(),
    )
    db.add(entry)
    await db.flush()
    return entry


async def record_operation_log(
    db: AsyncSession,
    *,
    request: Request | None = None,
    user_id: str | None = None,
    user_email: str | None = None,
    category: str = "system",
    module: str,
    action: str,
    summary: str = "",
    target_type: str | None = None,
    target_id: str | None = None,
    status: str = "success",
    status_code: int = 200,
    detail: dict | None = None,
) -> OperationLog:
    entry = OperationLog(
        user_id=user_id,
        user_email=user_email,
        category=category,
        module=module,
        action=action,
        summary=summary,
        target_type=target_type,
        target_id=target_id,
        status=status,
        status_code=status_code,
        ip_address=get_client_ip(request) if request else None,
        detail=detail or {},
        created_at=epoch_now(),
    )
    db.add(entry)
    await db.flush()
    return entry
