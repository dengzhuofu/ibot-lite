"""Enterprise AI Usage Terms configuration and user acceptance routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_operation_log
from app.core.database import get_db
from app.core.security import get_admin_user, get_current_user
from app.models.auth import SystemConfig, User
from app.models.base import epoch_now
from app.routers.config import DEFAULT_AI_TERMS, get_config_value
from app.schemas.auth import AiTermsPayload

router = APIRouter()


@router.get("/", response_model=AiTermsPayload)
async def get_ai_terms(db: AsyncSession = Depends(get_db)):
    data = await get_config_value(db, "ai_terms", DEFAULT_AI_TERMS)
    return AiTermsPayload(**data)


@router.put("/", response_model=AiTermsPayload)
async def update_ai_terms(
    body: AiTermsPayload,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    payload = body.model_dump()
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "ai_terms"))
    ).scalar_one_or_none()
    now = epoch_now()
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
        category="admin",
        module="terms",
        action="terms.updated",
        summary=f"Updated AI terms (v{body.version}, enabled={body.enabled})",
    )
    await db.commit()
    return body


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
        category="compliance",
        module="terms",
        action="terms.accepted",
        summary=f"User accepted AI terms v{version}",
    )
    await db.commit()
    return {"status": "ok", "version": version, "accepted_at": now}
