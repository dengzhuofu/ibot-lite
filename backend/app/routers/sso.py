"""Topform Central SSO v2.0 HTTP routes (/api/v1/auths/sso/*)."""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import RedirectResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_login_log, record_operation_log
from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import create_user_session
from app.core.sso import (
    SsoAuthorizationError,
    SsoConfig,
    SsoConfigurationError,
    SsoError,
    SsoIdentityError,
    SsoVerificationError,
    authorize,
    build_login_url,
    build_logout_url,
    extract_identity,
    load_config,
    verify_token,
)
from app.models.auth import User
from app.models.base import epoch_now

log = logging.getLogger(__name__)
router = APIRouter()


def _get_sso_config() -> SsoConfig:
    s = get_settings()
    env_map = {
        "SSO_ENABLED": "true" if s.sso_enabled else "false",
        "SSO_BASE_URL": s.sso_base_url,
        "SSO_APP_ORIGIN": s.sso_app_origin,
        "SSO_CALLBACK_PATH": s.sso_callback_path,
        "SSO_ALLOWED_DOMAINS": s.sso_allowed_domains,
        "SSO_DENIED_EMAILS": s.sso_denied_emails,
        "SSO_ROLE_MAP": s.sso_role_map,
        "SSO_SYNC_ROLES": "true" if s.sso_sync_roles else "false",
        "SSO_STRICT_WHITELIST": "true" if s.sso_strict_whitelist else "false",
        "SSO_DEFAULT_ROLE": s.sso_default_role,
        "SSO_TIMEOUT": str(s.sso_timeout),
    }
    return load_config(env=env_map)


class LiteUserStore:
    """Adapter bridging core.sso.UserStore protocol to iBot Lite's SQLAlchemy User table."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_by_email(self, email: str):
        res = await self.db.execute(select(User).where(func.lower(User.email) == email.lower()))
        return res.scalar_one_or_none()

    async def create(self, email: str, name: str, oid: str, role: str):
        now = epoch_now()
        user_count = (await self.db.execute(select(func.count(User.id)))).scalar_one() or 0
        assigned_role = "admin" if user_count == 0 else role
        user = User(
            email=email.strip().lower(),
            name=name.strip() or email.split("@")[0],
            role=assigned_role,
            is_active=True,
            auth_source="sso",
            oauth_sub=oid or None,
            created_at=now,
            updated_at=now,
            last_active_at=now,
        )
        self.db.add(user)
        await self.db.flush()
        return user

    async def set_role(self, email: str, role: str):
        user = await self.get_by_email(email)
        if user is None:
            return None
        user.role = role
        user.updated_at = epoch_now()
        await self.db.flush()
        return user


def _http_error(exc: SsoError) -> HTTPException:
    if isinstance(exc, SsoAuthorizationError):
        return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    if isinstance(exc, SsoIdentityError):
        return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))
    if isinstance(exc, SsoVerificationError):
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc))
    return HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc))


@router.get("/status")
async def sso_status():
    cfg = _get_sso_config()
    return {
        "enabled": cfg.enabled,
        "base_url": cfg.base_url,
        "app_origin": cfg.app_origin,
        "callback_path": cfg.callback_path,
        "allowed_domains": list(cfg.allowed_domains),
        "strict_whitelist": cfg.strict_whitelist,
        "sync_roles": cfg.sync_roles,
        "role_map_size": len(cfg.role_map),
        "timeout": cfg.timeout,
    }


@router.get("/login")
async def sso_login():
    cfg = _get_sso_config()
    if not cfg.enabled:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="SSO disabled")
    try:
        url = build_login_url(cfg)
    except SsoConfigurationError as exc:
        raise _http_error(exc) from exc
    return RedirectResponse(url=url, status_code=status.HTTP_302_FOUND)


@router.get("/callback")
async def sso_callback(request: Request, token: str = "", db: AsyncSession = Depends(get_db)):
    cfg = _get_sso_config()
    if not cfg.enabled:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="SSO disabled")

    try:
        result = await asyncio.to_thread(verify_token, token, cfg)
        identity = extract_identity(result, cfg)
        store = LiteUserStore(db)
        user = await authorize(identity, cfg, store)
    except SsoError as exc:
        log.warning("SSO callback rejected: %s", exc)
        http_err = _http_error(exc)
        await record_login_log(
            db,
            request=request,
            auth_method="sso",
            status="failure",
            reason=str(exc)[:256],
        )
        await record_operation_log(
            db,
            request=request,
            category="auth",
            module="auth",
            action="auth.login_failed",
            summary="SSO sign-in failed",
            target_type="user",
            status="failure",
            status_code=http_err.status_code,
            detail={"auth_method": "sso", "reason": str(exc)[:256]},
        )
        await db.commit()
        raise http_err from exc

    session_token, _ = await create_user_session(db, user, request, auth_method="sso")
    await record_login_log(
        db,
        request=request,
        user_id=user.id,
        email=user.email,
        auth_method="sso",
        status="success",
    )
    await db.commit()

    settings = get_settings()
    redirect_target = f"{cfg.app_origin.rstrip('/')}/auth"
    resp = RedirectResponse(url=redirect_target, status_code=status.HTTP_302_FOUND)
    resp.set_cookie(
        key="token",
        value=session_token,
        httponly=False,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        max_age=settings.jwt_expire_minutes * 60,
        path="/",
    )
    return resp


@router.get("/logout")
async def sso_logout():
    cfg = _get_sso_config()
    url = build_logout_url(cfg) if cfg.enabled else "/auth?state=logout"
    resp = RedirectResponse(url=url, status_code=status.HTTP_302_FOUND)
    resp.delete_cookie("token", path="/")
    return resp
