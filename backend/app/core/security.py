"""Password hashing, JWT session management, MFA TOTP, and FastAPI auth dependencies."""

from __future__ import annotations

import base64
import io
import uuid
from typing import Any

import bcrypt
import jwt
import pyotp
import qrcode
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.models.auth import AuthSession, User
from app.models.base import epoch_now

bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    """Hash a plaintext password using bcrypt."""
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against a stored bcrypt hash."""
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def create_access_token(
    user_id: str,
    jti: str | None = None,
    expires_minutes: int | None = None,
    purpose: str = "session",
) -> tuple[str, str, int]:
    """Create a signed HS256 JWT and return (token, jti, expires_at_epoch)."""
    settings = get_settings()
    now = epoch_now()
    ttl = (expires_minutes or settings.jwt_expire_minutes) * 60
    exp = now + ttl
    token_jti = jti or str(uuid.uuid4())
    payload: dict[str, Any] = {
        "sub": user_id,
        "jti": token_jti,
        "purpose": purpose,
        "iat": now,
        "exp": exp,
    }
    token = jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithm)
    return token, token_jti, exp


def decode_token(token: str) -> dict[str, Any]:
    """Decode and validate a signed JWT."""
    settings = get_settings()
    try:
        return jwt.decode(
            token,
            settings.secret_key,
            algorithms=[settings.jwt_algorithm],
        )
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please sign in again.",
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
        ) from exc


def generate_mfa_secret(email: str, issuer: str = "iBot") -> tuple[str, str, str]:
    """Generate a TOTP secret, otpauth URI, and inline PNG data URL."""
    secret = pyotp.random_base32()
    uri = pyotp.totp.TOTP(secret).provisioning_uri(name=email, issuer_name=issuer)
    img = qrcode.make(uri)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    qr_data_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
    return secret, uri, qr_data_url


def verify_totp_code(secret: str, code: str) -> bool:
    """Verify a 6-digit TOTP code with a 1-step clock skew tolerance."""
    cleaned = code.strip().replace(" ", "")
    if not cleaned.isdigit() or len(cleaned) != 6:
        return False
    return bool(pyotp.TOTP(secret).verify(cleaned, valid_window=1))


def extract_bearer_or_cookie_token(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None,
) -> str | None:
    """Resolve JWT from Authorization header first, falling back to cookie."""
    if credentials and credentials.credentials:
        return credentials.credentials
    return request.cookies.get("token")


def get_client_ip(request: Request) -> str | None:
    """Extract client IP address respecting X-Forwarded-For."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


async def create_user_session(
    db: AsyncSession,
    user: User,
    request: Request,
    auth_method: str = "local",
) -> tuple[str, AuthSession]:
    """Persist an AuthSession record and issue its JWT."""
    token, jti, exp = create_access_token(user.id)
    now = epoch_now()
    session = AuthSession(
        user_id=user.id,
        token_jti=jti,
        auth_method=auth_method,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent", "")[:512],
        expires_at=exp,
        created_at=now,
        last_used_at=now,
    )
    user.last_active_at = now
    db.add(session)
    await db.flush()
    return token, session


async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Resolve and validate the authenticated user from JWT + AuthSession."""
    token = extract_bearer_or_cookie_token(request, credentials)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )

    if token.startswith("sk-ibot-"):
        from app.models.auth import SystemConfig

        cfg_row = (
            await db.execute(select(SystemConfig).where(SystemConfig.key == "auth_settings"))
        ).scalar_one_or_none()
        cfg = cfg_row.value if cfg_row and isinstance(cfg_row.value, dict) else {}
        if cfg.get("enable_api_keys", True) is False:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="API keys are disabled by administrator.",
            )
        user = (
            await db.execute(select(User).where(User.api_key == token))
        ).scalar_one_or_none()
        if user is None or not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid API key.",
            )
        request.state.auth_session = None
        return user

    payload = decode_token(token)
    if payload.get("purpose") != "session":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid session token purpose.",
        )

    user_id = payload.get("sub")
    jti = payload.get("jti")
    if not user_id or not jti:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed authentication token.",
        )

    sess_res = await db.execute(
        select(AuthSession).where(
            AuthSession.token_jti == jti,
            AuthSession.user_id == user_id,
        )
    )
    auth_session = sess_res.scalar_one_or_none()
    if auth_session is None or auth_session.is_revoked or auth_session.expires_at < epoch_now():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session has been revoked or expired.",
        )

    user_res = await db.execute(select(User).where(User.id == user_id))
    user = user_res.scalar_one_or_none()
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled or does not exist.",
        )

    request.state.auth_session = auth_session
    return user


async def get_verified_user(user: User = Depends(get_current_user)) -> User:
    """Require an approved (non-pending) user."""
    if user.role not in {"admin", "user"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is awaiting administrator approval.",
        )
    return user


async def get_admin_user(user: User = Depends(get_current_user)) -> User:
    """Require an administrator account."""
    if user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges required.",
        )
    return user
