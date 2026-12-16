"""Enterprise embedded Web Apps, server-side Web App Groups, per-user sidebar prefs, and VDV handoff tickets."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from urllib.parse import urlencode, urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import (
    audience_covers,
    get_owner_names,
    get_user_group_ids,
    get_user_group_names,
    has_access,
    is_shared_grants,
    normalize_access_grants,
    require_workspace_permission,
    validate_sharing_permissions,
)
from app.core.audit import record_operation_log
from app.core.database import get_db
from app.core.security import get_verified_user
from app.models.apps import WebApp, WebAppGroup, WebAppSidebarPref
from app.models.auth import User
from app.models.base import epoch_now

router = APIRouter()


class AccessGrantsPayload(BaseModel):
    access_grants: list[dict] = Field(default_factory=list)


class GroupReorderPayload(BaseModel):
    group_ids: list[str] = Field(default_factory=list)


class SidebarPrefPayload(BaseModel):
    in_sidebar: bool = True


class WebAppGroupPayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    description: str = ""
    position: int = 0
    access_grants: list[dict] | None = None


class WebAppCreatePayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    url: str = Field(min_length=4)
    description: str = ""
    icon_url: str | None = None
    group_id: str | None = None
    show_in_sidebar: bool = True
    is_active: bool = True
    access_grants: list[dict] = Field(
        default_factory=lambda: [{"principal_type": "user", "principal_id": "*", "permission": "read"}]
    )


class WebAppPatchPayload(BaseModel):
    name: str | None = None
    url: str | None = None
    description: str | None = None
    icon_url: str | None = None
    group_id: str | None = None
    clear_group: bool = False
    show_in_sidebar: bool | None = None
    is_active: bool | None = None
    position: int | None = None
    access_grants: list[dict] | None = None


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _normalize_origin(url: str) -> str:
    parsed = urlsplit((url or "").strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return ""
    host = parsed.hostname.lower()
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    port = parsed.port
    default_port = 443 if parsed.scheme == "https" else 80
    if port and port != default_port:
        return f"{parsed.scheme}://{host}:{port}"
    return f"{parsed.scheme}://{host}"


def encode_embed_ticket(user_id: str, email: str, secret: str, ttl_seconds: int = 60) -> str:
    """Create a short-lived HMAC-SHA256 handoff ticket compatible with VDV /auth/ibot-embed."""
    payload = {
        "uid": str(user_id),
        "email": email.strip().lower(),
        "exp": int(time.time()) + ttl_seconds,
    }
    raw_payload = json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    payload_b64 = _b64url_encode(raw_payload)
    sig = hmac.new(secret.encode("utf-8"), payload_b64.encode("ascii"), hashlib.sha256).digest()
    return f"{payload_b64}.{_b64url_encode(sig)}"


def build_embed_handoff_url(
    app_url: str,
    user: User,
    user_group_names: set[str],
) -> tuple[str, bool]:
    """Rewrite app_url to /auth/ibot-embed when secret, origin allowlist, and VDV access all match."""
    secret = (os.getenv("IBOT_EMBED_SECRET") or os.getenv("VDV_EMBED_SECRET") or "").strip()
    if len(secret) < 16 or not user.email:
        return app_url, False

    raw_origins = os.getenv("IBOT_EMBED_ALLOWED_ORIGINS", "")
    allowed_origins = {
        _normalize_origin(item)
        for item in raw_origins.split(",")
        if item.strip()
    }
    allowed_origins.discard("")
    if not allowed_origins:
        return app_url, False

    target_origin = _normalize_origin(app_url)
    if not target_origin or target_origin not in allowed_origins:
        return app_url, False

    required_group = (os.getenv("IBOT_EMBED_GROUP_NAME") or "VDV").strip().lower()
    allow_admin = (os.getenv("IBOT_EMBED_ALLOW_ADMIN") or "true").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }
    has_group_access = required_group in user_group_names or (allow_admin and user.role == "admin")
    if not has_group_access:
        return app_url, False

    parsed = urlsplit(app_url)
    next_path = parsed.path or "/"
    if parsed.query:
        next_path = f"{next_path}?{parsed.query}"

    handoff_path = (os.getenv("IBOT_EMBED_HANDOFF_PATH") or "/auth/ibot-embed").strip()
    if not handoff_path.startswith("/"):
        handoff_path = "/auth/ibot-embed"

    ticket = encode_embed_ticket(user.id, user.email, secret, ttl_seconds=60)
    query = urlencode({"ticket": ticket, "next": next_path})
    return f"{target_origin}{handoff_path}?{query}", True


def _validate_url(value: str) -> str:
    url = (value or "").strip()
    if not url:
        raise HTTPException(status_code=400, detail="A website URL is required.")
    if "://" not in url:
        url = f"https://{url}"
    parsed = urlsplit(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Only http:// and https:// URLs can be embedded.")
    if parsed.username is not None or parsed.password is not None:
        raise HTTPException(status_code=400, detail="The URL must not contain credentials.")
    return url


def _serialize_group(
    g: WebAppGroup,
    app_ids: list[str],
    user: User,
    user_group_ids: set[str],
) -> dict:
    grants = normalize_access_grants(g.access_grants)
    return {
        "id": g.id,
        "user_id": g.user_id,
        "name": g.name,
        "description": g.description,
        "position": g.position,
        "app_ids": app_ids,
        "access_grants": grants,
        "is_shared": is_shared_grants(grants),
        "write_access": has_access(user, g.user_id, grants, user_group_ids, "write"),
        "created_at": g.created_at,
        "updated_at": g.updated_at,
    }


def _serialize_app(
    app_rec: WebApp,
    user: User,
    user_group_ids: set[str],
    owner_names: dict[str, str],
    sidebar_prefs: dict[str, bool] | None = None,
) -> dict:
    grants = normalize_access_grants(app_rec.access_grants)
    in_sidebar = (
        sidebar_prefs[app_rec.id]
        if sidebar_prefs is not None and app_rec.id in sidebar_prefs
        else app_rec.show_in_sidebar
    )
    return {
        "id": app_rec.id,
        "user_id": app_rec.user_id,
        "owner_name": owner_names.get(app_rec.user_id or "", ""),
        "group_id": app_rec.group_id,
        "name": app_rec.name,
        "url": app_rec.url,
        "description": app_rec.description,
        "icon_url": app_rec.icon_url,
        "show_in_sidebar": app_rec.show_in_sidebar,
        "in_sidebar": in_sidebar,
        "is_active": app_rec.is_active,
        "position": app_rec.position,
        "access_grants": grants,
        "write_access": has_access(user, app_rec.user_id, grants, user_group_ids, "write"),
        "created_at": app_rec.created_at,
        "updated_at": app_rec.updated_at,
    }


async def _get_user_sidebar_prefs(db: AsyncSession, user_id: str) -> dict[str, bool]:
    rows = (
        await db.execute(select(WebAppSidebarPref).where(WebAppSidebarPref.user_id == user_id))
    ).scalars().all()
    return {r.app_id: r.in_sidebar for r in rows}


# ---------------------------------------------------------------------------
# Web App Groups
# ---------------------------------------------------------------------------


@router.get("/groups")
async def list_web_app_groups(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    user_group_ids = await get_user_group_ids(db, user.id)
    groups = (
        await db.execute(select(WebAppGroup).order_by(WebAppGroup.position.asc(), WebAppGroup.name.asc()))
    ).scalars().all()
    apps = (await db.execute(select(WebApp).order_by(WebApp.position.asc(), WebApp.name.asc()))).scalars().all()

    apps_by_group: dict[str, list[str]] = {}
    for a in apps:
        if a.group_id and has_access(user, a.user_id, a.access_grants, user_group_ids, "read"):
            apps_by_group.setdefault(a.group_id, []).append(a.id)

    visible = [
        _serialize_group(g, apps_by_group.get(g.id, []), user, user_group_ids)
        for g in groups
        if has_access(user, g.user_id, g.access_grants, user_group_ids, "read")
    ]
    return visible


@router.post("/groups", status_code=status.HTTP_201_CREATED)
async def create_web_app_group(
    body: WebAppGroupPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    await require_workspace_permission(db, user, "apps")
    now = epoch_now()
    grants = normalize_access_grants(body.access_grants) if user.role == "admin" else []
    grp = WebAppGroup(
        user_id=user.id,
        name=body.name.strip(),
        description=body.description.strip(),
        position=body.position,
        access_grants=grants,
        created_at=now,
        updated_at=now,
    )
    db.add(grp)
    await db.commit()
    user_group_ids = await get_user_group_ids(db, user.id)
    return _serialize_group(grp, [], user, user_group_ids)


@router.post("/groups/reorder")
async def reorder_web_app_groups(
    body: GroupReorderPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    user_group_ids = await get_user_group_ids(db, user.id)
    rows = (await db.execute(select(WebAppGroup))).scalars().all()
    by_id = {g.id: g for g in rows}
    now = epoch_now()
    for idx, gid in enumerate(body.group_ids):
        grp = by_id.get(gid)
        if grp is not None and has_access(user, grp.user_id, grp.access_grants, user_group_ids, "write"):
            grp.position = idx
            grp.updated_at = now
    await db.commit()
    return {"status": "ok"}


@router.patch("/groups/{group_id}")
async def update_web_app_group(
    group_id: str,
    body: WebAppGroupPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    grp = (await db.execute(select(WebAppGroup).where(WebAppGroup.id == group_id))).scalar_one_or_none()
    if grp is None:
        raise HTTPException(status_code=404, detail="APP group not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, grp.user_id, grp.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to update this APP group.")
    grp.name = body.name.strip()
    grp.description = body.description.strip()
    grp.position = body.position
    if body.access_grants is not None and user.role == "admin":
        next_grants = normalize_access_grants(body.access_grants)
        members = (await db.execute(select(WebApp).where(WebApp.group_id == group_id))).scalars().all()
        for app_rec in members:
            if not audience_covers(app_rec.access_grants, next_grants):
                raise HTTPException(
                    status_code=400,
                    detail=f"APP '{app_rec.name}' is not visible to the target group audience. Expand its permissions first.",
                )
        grp.access_grants = next_grants
    grp.updated_at = epoch_now()
    await db.commit()
    app_ids = list(
        (await db.execute(select(WebApp.id).where(WebApp.group_id == grp.id))).scalars().all()
    )
    return _serialize_group(grp, app_ids, user, user_group_ids)


@router.put("/groups/{group_id}/access")
async def update_web_app_group_access(
    group_id: str,
    body: AccessGrantsPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Only administrators can publish APP groups.")
    grp = (await db.execute(select(WebAppGroup).where(WebAppGroup.id == group_id))).scalar_one_or_none()
    if grp is None:
        raise HTTPException(status_code=404, detail="APP group not found.")
    next_grants = normalize_access_grants(body.access_grants)
    members = (await db.execute(select(WebApp).where(WebApp.group_id == group_id))).scalars().all()
    for app_rec in members:
        if not audience_covers(app_rec.access_grants, next_grants):
            raise HTTPException(
                status_code=400,
                detail=f"APP '{app_rec.name}' is not visible to the target group audience. Expand its permissions first.",
            )
    grp.access_grants = next_grants
    grp.updated_at = epoch_now()
    await db.commit()
    user_group_ids = await get_user_group_ids(db, user.id)
    return _serialize_group(grp, [m.id for m in members], user, user_group_ids)


@router.delete("/groups/{group_id}")
async def delete_web_app_group(
    group_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    grp = (await db.execute(select(WebAppGroup).where(WebAppGroup.id == group_id))).scalar_one_or_none()
    if grp is None:
        raise HTTPException(status_code=404, detail="APP group not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, grp.user_id, grp.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to delete this APP group.")
    await db.delete(grp)
    await db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Web Apps
# ---------------------------------------------------------------------------


@router.get("/")
async def list_web_apps(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    user_group_ids = await get_user_group_ids(db, user.id)
    rows = (
        await db.execute(select(WebApp).order_by(WebApp.position.asc(), WebApp.updated_at.desc()))
    ).scalars().all()
    visible = [r for r in rows if has_access(user, r.user_id, r.access_grants, user_group_ids, "read")]
    owner_names = await get_owner_names(db, {r.user_id or "" for r in visible})
    sidebar_prefs = await _get_user_sidebar_prefs(db, user.id)
    return [_serialize_app(r, user, user_group_ids, owner_names, sidebar_prefs) for r in visible]


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_web_app(
    body: WebAppCreatePayload,
    request: Request,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    await require_workspace_permission(db, user, "apps")
    grants = await validate_sharing_permissions(db, user, body.access_grants, "apps")
    clean_url = _validate_url(body.url)
    if body.group_id:
        grp = (await db.execute(select(WebAppGroup).where(WebAppGroup.id == body.group_id))).scalar_one_or_none()
        if grp and is_shared_grants(grp.access_grants) and not audience_covers(grants, grp.access_grants):
            raise HTTPException(
                status_code=400,
                detail=f"This APP must be visible to the same audience as shared group '{grp.name}'.",
            )

    now = epoch_now()
    rec = WebApp(
        user_id=user.id,
        group_id=body.group_id or None,
        name=body.name.strip(),
        url=clean_url,
        description=body.description.strip(),
        icon_url=body.icon_url,
        show_in_sidebar=body.show_in_sidebar,
        is_active=body.is_active,
        access_grants=grants,
        created_at=now,
        updated_at=now,
    )
    db.add(rec)
    await db.flush()
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="workspace",
        module="apps",
        action="apps.create",
        summary=f"Created APP {rec.name}",
        target_type="web_app",
        target_id=rec.id,
    )
    await db.commit()
    user_group_ids = await get_user_group_ids(db, user.id)
    return _serialize_app(rec, user, user_group_ids, {user.id: user.name})


@router.patch("/{app_id}")
async def update_web_app(
    app_id: str,
    body: WebAppPatchPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(WebApp).where(WebApp.id == app_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="APP not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to update this APP.")

    if body.access_grants is not None:
        next_grants = await validate_sharing_permissions(db, user, body.access_grants, "apps")
    else:
        next_grants = normalize_access_grants(rec.access_grants)
    target_group_id = None if body.clear_group else (body.group_id if body.group_id is not None else rec.group_id)

    if target_group_id:
        grp = (await db.execute(select(WebAppGroup).where(WebAppGroup.id == target_group_id))).scalar_one_or_none()
        if grp and is_shared_grants(grp.access_grants) and not audience_covers(next_grants, grp.access_grants):
            raise HTTPException(
                status_code=400,
                detail=f"Cannot assign APP to shared group '{grp.name}': expand APP permissions first.",
            )

    if body.name is not None:
        rec.name = body.name.strip()
    if body.url is not None:
        rec.url = _validate_url(body.url)
    if body.description is not None:
        rec.description = body.description.strip()
    if body.icon_url is not None:
        rec.icon_url = body.icon_url
    if body.clear_group or body.group_id is not None:
        rec.group_id = target_group_id
    if body.show_in_sidebar is not None:
        rec.show_in_sidebar = body.show_in_sidebar
    if body.is_active is not None:
        rec.is_active = body.is_active
    if body.position is not None:
        rec.position = body.position
    if body.access_grants is not None:
        rec.access_grants = next_grants
    rec.updated_at = epoch_now()
    await db.commit()
    owner_names = await get_owner_names(db, {rec.user_id or ""})
    sidebar_prefs = await _get_user_sidebar_prefs(db, user.id)
    return _serialize_app(rec, user, user_group_ids, owner_names, sidebar_prefs)


@router.put("/{app_id}/sidebar")
async def set_user_web_app_sidebar(
    app_id: str,
    body: SidebarPrefPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Toggle per-user visibility of an embedded APP in the current user's sidebar."""
    rec = (await db.execute(select(WebApp).where(WebApp.id == app_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="APP not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")

    now = epoch_now()
    pref = (
        await db.execute(
            select(WebAppSidebarPref).where(
                WebAppSidebarPref.user_id == user.id,
                WebAppSidebarPref.app_id == app_id,
            )
        )
    ).scalar_one_or_none()
    if pref is None:
        db.add(WebAppSidebarPref(user_id=user.id, app_id=app_id, in_sidebar=body.in_sidebar, updated_at=now))
    else:
        pref.in_sidebar = body.in_sidebar
        pref.updated_at = now
    await db.commit()
    return {"id": app_id, "in_sidebar": body.in_sidebar}


@router.put("/{app_id}/access")
async def update_web_app_access(
    app_id: str,
    body: AccessGrantsPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(WebApp).where(WebApp.id == app_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="APP not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to update permissions.")

    next_grants = await validate_sharing_permissions(db, user, body.access_grants, "apps")
    removed_from_groups: list[str] = []
    if rec.group_id:
        grp = (await db.execute(select(WebAppGroup).where(WebAppGroup.id == rec.group_id))).scalar_one_or_none()
        if grp and is_shared_grants(grp.access_grants) and not audience_covers(next_grants, grp.access_grants):
            removed_from_groups.append(grp.name)
            rec.group_id = None

    rec.access_grants = next_grants
    rec.updated_at = epoch_now()
    await db.commit()
    owner_names = await get_owner_names(db, {rec.user_id or ""})
    sidebar_prefs = await _get_user_sidebar_prefs(db, user.id)
    payload = _serialize_app(rec, user, user_group_ids, owner_names, sidebar_prefs)
    payload["removed_from_groups"] = removed_from_groups
    return payload


@router.post("/{app_id}/handoff")
async def create_web_app_handoff(
    app_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Resolve embedded iframe URL with VDV-compatible /auth/ibot-embed signed ticket handoff."""
    rec = (await db.execute(select(WebApp).where(WebApp.id == app_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="APP not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")

    user_group_names = await get_user_group_names(db, user.id)
    embed_url, handoff = build_embed_handoff_url(rec.url, user, user_group_names)
    return {
        "url": embed_url,
        "handoff": handoff,
        "handoff_url": embed_url,
        "original_url": rec.url,
    }


@router.delete("/{app_id}")
async def delete_web_app(
    app_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(WebApp).where(WebApp.id == app_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="APP not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to delete this APP.")
    await db.delete(rec)
    await db.commit()
    return {"status": "ok"}
