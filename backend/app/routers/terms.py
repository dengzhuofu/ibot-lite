"""Enterprise AI Usage Terms configuration, stats, toggle, and user acceptance routes."""

from __future__ import annotations

import re

from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_operation_log
from app.core.database import get_db
from app.core.security import get_admin_user, get_current_user
from app.models.auth import SystemConfig, User
from app.models.base import epoch_now
from app.routers.config import DEFAULT_AI_TERMS, get_config_value
from app.schemas.auth import AiTermsEnabledRequest, AiTermsPayload

router = APIRouter()


def _bump_minor_version(ver: str) -> str:
    s = (ver or "1.0").strip()
    m = re.match(r"^(\d+)\.(\d+)$", s)
    if m:
        return f"{m.group(1)}.{int(m.group(2)) + 1}"
    m_int = re.match(r"^(\d+)$", s)
    if m_int:
        return f"{m_int.group(1)}.1"
    return f"{s}.1"


@router.get("/", response_model=AiTermsPayload)
async def get_ai_terms(db: AsyncSession = Depends(get_db)):
    data = await get_config_value(db, "ai_terms", DEFAULT_AI_TERMS)
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "ai_terms"))
    ).scalar_one_or_none()
    if row is not None and not data.get("updated_at"):
        data = {**data, "updated_at": row.updated_at}
    return AiTermsPayload(**data)


@router.get("/stats")
async def get_ai_terms_stats(
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    data = await get_config_value(db, "ai_terms", DEFAULT_AI_TERMS)
    version = str(data.get("version") or "1.0")
    total_users = (
        await db.execute(select(func.count(User.id)).where(User.is_active.is_(True)))
    ).scalar_one() or 0
    accepted_count = (
        await db.execute(
            select(func.count(User.id)).where(
                User.is_active.is_(True),
                User.terms_accepted_version == version,
            )
        )
    ).scalar_one() or 0
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "ai_terms"))
    ).scalar_one_or_none()
    return {
        "enabled": bool(data.get("enabled", False)),
        "version": version,
        "accepted_count": int(accepted_count),
        "total_users": int(total_users),
        "updated_at": data.get("updated_at") or (row.updated_at if row else None),
    }


@router.patch("/enabled", response_model=AiTermsPayload)
async def toggle_ai_terms_enabled(
    body: AiTermsEnabledRequest,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    current = await get_config_value(db, "ai_terms", DEFAULT_AI_TERMS)
    now = epoch_now()
    payload = {**DEFAULT_AI_TERMS, **current, "enabled": body.enabled, "updated_at": now}
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "ai_terms"))
    ).scalar_one_or_none()
    if row is None:
        db.add(SystemConfig(key="ai_terms", value=payload, updated_at=now))
    else:
        row.value = payload
        row.updated_at = now

    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="update",
        module="terms",
        action="terms.toggle_enabled",
        summary=f"{'Enabled' if body.enabled else 'Hidden'} AI usage notice popup",
        detail={"enabled": body.enabled, "version": payload.get("version")},
    )
    await db.commit()
    return AiTermsPayload(**payload)


@router.put("/", response_model=AiTermsPayload)
async def update_ai_terms(
    body: AiTermsPayload,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    current = await get_config_value(db, "ai_terms", DEFAULT_AI_TERMS)
    next_version = (
        _bump_minor_version(str(current.get("version") or body.version or "1.0"))
        if body.bump_version
        else (body.version.strip() or "1.0")
    )
    now = epoch_now()
    payload = {
        "enabled": body.enabled,
        "version": next_version,
        "title_zh": body.title_zh.strip() or DEFAULT_AI_TERMS["title_zh"],
        "title_en": body.title_en.strip() or DEFAULT_AI_TERMS["title_en"],
        "content_zh": body.content_zh,
        "content_en": body.content_en,
        "updated_at": now,
    }
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "ai_terms"))
    ).scalar_one_or_none()
    if row is None:
        db.add(SystemConfig(key="ai_terms", value=payload, updated_at=now))
    else:
        row.value = payload
        row.updated_at = now

    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="update",
        module="terms",
        action="terms.published" if body.bump_version else "terms.updated",
        summary=f"{'Published' if body.bump_version else 'Updated'} AI usage notice (v{next_version})",
        detail={"version": next_version, "enabled": body.enabled, "bump_version": body.bump_version},
    )
    await db.commit()
    return AiTermsPayload(**payload)


@router.post("/accept")
async def accept_ai_terms(
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    terms = await get_config_value(db, "ai_terms", DEFAULT_AI_TERMS)
    version = str(terms.get("version", "1.0"))
    now = epoch_now()
    user.terms_accepted_version = version
    user.terms_accepted_at = now
    user.updated_at = now
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="update",
        module="terms",
        action="terms.accepted",
        summary=f"User accepted AI terms v{version}",
    )
    await db.commit()
    return {"status": "ok", "version": version, "accepted_at": now}
