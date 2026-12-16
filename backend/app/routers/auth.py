"""Local authentication, profile, session revocation, and TOTP MFA routes."""

from __future__ import annotations

import secrets
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_login_log, record_operation_log
from app.core.config import get_settings
from app.core.database import get_db
from app.core.rbac import get_effective_permissions
from app.core.security import (
    create_access_token,
    create_user_session,
    decode_token,
    generate_mfa_secret,
    get_current_user,
    hash_password,
    verify_password,
    verify_totp_code,
)
from app.models.auth import AuthCredential, AuthSession, SystemConfig, User
from app.models.base import epoch_now
from app.services.mailer import send_email
from app.schemas.auth import (
    AuthResponse,
    MfaChallengeVerifyRequest,
    MfaCodeRequest,
    MfaSetupResponse,
    SessionItem,
    SignInRequest,
    SignUpRequest,
    UpdatePasswordRequest,
    UpdateProfileRequest,
    UserProfileResponse,
)

router = APIRouter()


async def build_user_profile(db: AsyncSession, user: User) -> UserProfileResponse:
    perms = await get_effective_permissions(db, user)
    return UserProfileResponse(
        id=user.id,
        email=user.email,
        name=user.name,
        role=user.role,
        is_active=user.is_active,
        auth_source=user.auth_source,
        profile_image_url=user.profile_image_url,
        settings=user.settings or {},
        info=user.info or {},
        has_api_key=bool(user.api_key),
        mfa_enabled=user.mfa_enabled,
        terms_accepted_version=user.terms_accepted_version,
        terms_accepted_at=user.terms_accepted_at,
        last_active_at=user.last_active_at,
        created_at=user.created_at,
        permissions=perms,
    )


def _set_auth_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key="token",
        value=token,
        httponly=False,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        max_age=settings.jwt_expire_minutes * 60,
        path="/",
    )


@router.post("/signup", response_model=AuthResponse)
async def sign_up(
    body: SignUpRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    settings = get_settings()
    email = body.email.strip().lower()

    total_users = (await db.execute(select(func.count(User.id)))).scalar_one() or 0
    is_first_user = total_users == 0
    if not is_first_user and not settings.enable_signup:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Self-registration is disabled. Please sign in with Microsoft SSO.",
        )

    existing = (
        await db.execute(select(User).where(func.lower(User.email) == email))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    now = epoch_now()
    role = "admin" if is_first_user else settings.default_user_role
    user = User(
        email=email,
        name=body.name.strip(),
        role=role,
        is_active=True,
        auth_source="local",
        created_at=now,
        updated_at=now,
        last_active_at=now,
    )
    db.add(user)
    await db.flush()

    cred = AuthCredential(
        user_id=user.id,
        password_hash=hash_password(body.password),
        updated_at=now,
    )
    db.add(cred)

    token, _ = await create_user_session(db, user, request, auth_method="local")
    await record_login_log(
        db,
        request=request,
        user_id=user.id,
        email=user.email,
        auth_method="local_signup",
        status="success",
    )
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="auth",
        module="auth",
        action="auth.signup",
        summary=f"Account registered ({role})",
        target_type="user",
        target_id=user.id,
    )
    await db.commit()

    _set_auth_cookie(response, token)
    return AuthResponse(token=token, user=await build_user_profile(db, user))


@router.post("/signin", response_model=AuthResponse)
async def sign_in(
    body: SignInRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    email = body.email.strip().lower()
    user = (
        await db.execute(select(User).where(func.lower(User.email) == email))
    ).scalar_one_or_none()
    if user is None:
        await record_login_log(
            db,
            request=request,
            email=email,
            auth_method="local",
            status="failure",
            reason="Invalid credentials",
        )
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    if not user.is_active:
        await record_login_log(
            db,
            request=request,
            user_id=user.id,
            email=email,
            auth_method="local",
            status="failure",
            reason="Account disabled",
        )
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account has been disabled.",
        )

    cred = (
        await db.execute(select(AuthCredential).where(AuthCredential.user_id == user.id))
    ).scalar_one_or_none()
    if cred is None or not verify_password(body.password, cred.password_hash):
        await record_login_log(
            db,
            request=request,
            user_id=user.id,
            email=email,
            auth_method="local",
            status="failure",
            reason="Invalid credentials",
        )
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    if user.mfa_enabled and user.mfa_secret:
        mfa_token, _, _ = create_access_token(user.id, expires_minutes=5, purpose="mfa_challenge")
        await record_login_log(
            db,
            request=request,
            user_id=user.id,
            email=email,
            auth_method="local",
            status="mfa_required",
        )
        await db.commit()
        return AuthResponse(mfa_required=True, mfa_token=mfa_token)

    token, _ = await create_user_session(db, user, request, auth_method="local")
    await record_login_log(
        db,
        request=request,
        user_id=user.id,
        email=user.email,
        auth_method="local",
        status="success",
    )
    await db.commit()

    _set_auth_cookie(response, token)
    return AuthResponse(token=token, user=await build_user_profile(db, user))


@router.post("/mfa/challenge", response_model=AuthResponse)
async def verify_mfa_challenge(
    body: MfaChallengeVerifyRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    payload = decode_token(body.mfa_token)
    if payload.get("purpose") != "mfa_challenge":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid MFA challenge token.",
        )

    user = (
        await db.execute(select(User).where(User.id == payload.get("sub")))
    ).scalar_one_or_none()
    if user is None or not user.is_active or not user.mfa_secret:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="MFA verification failed.",
        )

    if not verify_totp_code(user.mfa_secret, body.code):
        await record_login_log(
            db,
            request=request,
            user_id=user.id,
            email=user.email,
            auth_method="mfa",
            status="failure",
            reason="Invalid TOTP code",
        )
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid 6-digit verification code.",
        )

    token, _ = await create_user_session(db, user, request, auth_method="local+mfa")
    await record_login_log(
        db,
        request=request,
        user_id=user.id,
        email=user.email,
        auth_method="local+mfa",
        status="success",
    )
    await db.commit()

    _set_auth_cookie(response, token)
    return AuthResponse(token=token, user=await build_user_profile(db, user))


@router.post("/signout")
async def sign_out(
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    auth_session: AuthSession | None = getattr(request.state, "auth_session", None)
    if auth_session is not None:
        auth_session.is_revoked = True
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="auth",
        module="auth",
        action="auth.signout",
        summary="User signed out",
    )
    await db.commit()
    response.delete_cookie("token", path="/")
    return {"status": "ok"}


@router.get("/me", response_model=UserProfileResponse)
async def get_me(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await build_user_profile(db, user)


def _deep_merge(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    out = dict(base)
    for k, v in patch.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


@router.patch("/me", response_model=UserProfileResponse)
async def update_me(
    body: UpdateProfileRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if body.name is not None:
        user.name = body.name.strip()
    if body.profile_image_url is not None:
        user.profile_image_url = body.profile_image_url or None
    if body.settings is not None:
        user.settings = _deep_merge(dict(user.settings or {}), body.settings)
    if body.info is not None:
        user.info = _deep_merge(dict(user.info or {}), body.info)
    user.updated_at = epoch_now()
    await db.commit()
    return await build_user_profile(db, user)


@router.get("/api-key")
async def get_my_api_key(user: User = Depends(get_current_user)):
    return {"api_key": user.api_key}


@router.post("/api-key")
async def create_my_api_key(
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    cfg_row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "auth_settings"))
    ).scalar_one_or_none()
    cfg = cfg_row.value if cfg_row and isinstance(cfg_row.value, dict) else {}
    if user.role != "admin" and cfg.get("enable_api_keys", True) is False:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="API keys are disabled by administrator.",
        )
    new_key = f"sk-ibot-{secrets.token_urlsafe(32)}"
    user.api_key = new_key
    user.updated_at = epoch_now()
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="security",
        module="auth",
        action="auth.api_key_created",
        summary="User generated a personal API key",
    )
    await db.commit()
    return {"api_key": new_key}


@router.delete("/api-key")
async def revoke_my_api_key(
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user.api_key = None
    user.updated_at = epoch_now()
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="security",
        module="auth",
        action="auth.api_key_revoked",
        summary="User revoked personal API key",
    )
    await db.commit()
    return {"status": "ok"}


class TestNotificationEmailPayload(BaseModel):
    to_email: str | None = None


class TestNotificationWebhookPayload(BaseModel):
    url: str = Field(min_length=8)


@router.post("/notifications/test-email")
async def test_user_notification_email(
    body: TestNotificationEmailPayload,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    info = user.info or {}
    target = (body.to_email or info.get("notification_email") or user.email or "").strip()
    if not target:
        raise HTTPException(status_code=400, detail="No recipient email configured.")
    try:
        await send_email(
            db,
            target,
            "iBot Notification Email Test",
            f"Hello {user.name},\n\nThis test email confirms your iBot notification delivery is configured.",
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Email delivery failed: {exc}") from exc
    return {"status": "ok", "to": target}


@router.post("/notifications/test-webhook")
async def test_user_notification_webhook(
    body: TestNotificationWebhookPayload,
    user: User = Depends(get_current_user),
):
    url = body.url.strip()
    if not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Webhook URL must start with http:// or https://")
    payload = {
        "event": "test",
        "source": "ibot",
        "user": {"id": user.id, "name": user.name, "email": user.email},
        "message": "iBot webhook connectivity test",
        "timestamp": epoch_now(),
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(url, json=payload)
            return {"ok": resp.status_code < 400, "status_code": resp.status_code}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Webhook test failed: {exc}") from exc


@router.post("/me/password")
async def update_password(
    body: UpdatePasswordRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    cred = (
        await db.execute(select(AuthCredential).where(AuthCredential.user_id == user.id))
    ).scalar_one_or_none()
    if cred is None or not verify_password(body.current_password, cred.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )

    cred.password_hash = hash_password(body.new_password)
    cred.updated_at = epoch_now()
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="security",
        module="auth",
        action="auth.password_changed",
        summary="User updated password",
    )
    await db.commit()
    return {"status": "ok"}


@router.get("/sessions", response_model=list[SessionItem])
async def list_sessions(
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    current: AuthSession | None = getattr(request.state, "auth_session", None)
    res = await db.execute(
        select(AuthSession)
        .where(AuthSession.user_id == user.id)
        .order_by(AuthSession.created_at.desc())
        .limit(50)
    )
    items = []
    for row in res.scalars().all():
        items.append(
            SessionItem(
                id=row.id,
                auth_method=row.auth_method,
                ip_address=row.ip_address,
                user_agent=row.user_agent,
                is_revoked=row.is_revoked,
                is_current=bool(current and current.id == row.id),
                expires_at=row.expires_at,
                created_at=row.created_at,
                last_used_at=row.last_used_at,
            )
        )
    return items


@router.delete("/sessions/{session_id}")
async def revoke_session(
    session_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    row = (
        await db.execute(
            select(AuthSession).where(
                AuthSession.id == session_id,
                AuthSession.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found.")
    row.is_revoked = True
    await db.commit()
    return {"status": "ok"}


@router.post("/mfa/setup", response_model=MfaSetupResponse)
async def setup_mfa(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    secret, uri, qr_data_url = generate_mfa_secret(user.email, issuer="iBot")
    user.mfa_secret = secret
    user.updated_at = epoch_now()
    await db.commit()
    return MfaSetupResponse(secret=secret, otpauth_uri=uri, qr_data_url=qr_data_url)


@router.post("/mfa/enable")
async def enable_mfa(
    body: MfaCodeRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not user.mfa_secret or not verify_totp_code(user.mfa_secret, body.code):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid verification code. Run setup first.",
        )
    user.mfa_enabled = True
    user.updated_at = epoch_now()
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="security",
        module="auth",
        action="auth.mfa_enabled",
        summary="User enabled TOTP MFA",
    )
    await db.commit()
    return {"status": "ok", "mfa_enabled": True}


@router.post("/mfa/disable")
async def disable_mfa(
    body: MfaCodeRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not user.mfa_enabled or not user.mfa_secret or not verify_totp_code(user.mfa_secret, body.code):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid verification code.",
        )
    user.mfa_enabled = False
    user.mfa_secret = None
    user.updated_at = epoch_now()
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="security",
        module="auth",
        action="auth.mfa_disabled",
        summary="User disabled TOTP MFA",
    )
    await db.commit()
    return {"status": "ok", "mfa_enabled": False}
