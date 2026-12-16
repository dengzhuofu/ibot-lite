"""Custom models, model groups, access_grants RBAC, reorder, coupled shared-group rules, and version history."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import (
    audience_covers,
    get_owner_names,
    get_user_group_ids,
    has_access,
    is_shared_grants,
    normalize_access_grants,
    require_workspace_permission,
    validate_sharing_permissions,
)
from app.core.audit import record_operation_log
from app.core.database import get_db
from app.core.security import get_admin_user, get_verified_user
from app.models.auth import User
from app.models.base import epoch_now
from app.models.chat import ModelConnection, ModelGroup, ModelRecord, ModelVersion
from app.models.knowledge import KnowledgeBase

router = APIRouter()


class AccessGrantsPayload(BaseModel):
    access_grants: list[dict] = Field(default_factory=list)


class GroupReorderPayload(BaseModel):
    group_ids: list[str] = Field(default_factory=list)


class ModelGroupPayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    description: str = ""
    position: int = 0
    access_grants: list[dict] | None = None


class ModelPayload(BaseModel):
    id: str = Field(min_length=1, max_length=128)
    name: str = Field(min_length=1, max_length=255)
    base_model_id: str | None = None
    connection_id: str | None = None
    group_id: str | None = None
    description: str = ""
    system_prompt: str = ""
    params: dict = Field(default_factory=dict)
    capabilities: dict = Field(default_factory=dict)
    knowledge_ids: list[str] = Field(default_factory=list)
    tool_ids: list[str] = Field(default_factory=list)
    skill_ids: list[str] = Field(default_factory=list)
    mcp_server_ids: list[str] = Field(default_factory=list)
    profile_image_url: str | None = None
    access_grants: list[dict] | None = None
    is_active: bool = True
    is_pinned: bool = False
    commit_message: str = ""


def _serialize_group(
    g: ModelGroup,
    model_ids: list[str],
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
        "model_ids": model_ids,
        "access_grants": grants,
        "is_shared": is_shared_grants(grants),
        "write_access": has_access(user, g.user_id, grants, user_group_ids, "write"),
        "created_at": g.created_at,
        "updated_at": g.updated_at,
    }


def _serialize_model(
    m: ModelRecord,
    user: User | None = None,
    user_group_ids: set[str] | None = None,
    owner_names: dict[str, str] | None = None,
) -> dict:
    grants = normalize_access_grants(m.access_grants)
    write_access = (
        has_access(user, m.user_id, grants, user_group_ids or set(), "write")
        if user is not None
        else True
    )
    return {
        "id": m.id,
        "name": m.name,
        "base_model_id": m.base_model_id,
        "connection_id": m.connection_id,
        "group_id": m.group_id,
        "user_id": m.user_id,
        "owner_name": (owner_names or {}).get(m.user_id or "", ""),
        "description": m.description,
        "system_prompt": m.system_prompt,
        "params": m.params or {},
        "capabilities": m.capabilities or {},
        "knowledge_ids": m.knowledge_ids or [],
        "tool_ids": m.tool_ids or [],
        "skill_ids": m.skill_ids or [],
        "mcp_server_ids": m.mcp_server_ids or [],
        "profile_image_url": m.profile_image_url,
        "access_grants": grants,
        "write_access": write_access,
        "is_active": m.is_active,
        "is_pinned": m.is_pinned,
        "position": getattr(m, "position", 0) or 0,
        "is_custom": True,
        "created_at": m.created_at,
        "updated_at": m.updated_at,
    }


async def _validate_model_for_shared_group(
    db: AsyncSession,
    model_name: str,
    model_grants: list[dict],
    knowledge_ids: list[str],
    group_name: str,
    group_grants: list[dict],
) -> None:
    if not is_shared_grants(group_grants):
        return
    if not audience_covers(model_grants, group_grants):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Agent '{model_name}' must be shared with at least the same audience "
                f"as group '{group_name}'."
            ),
        )
    if knowledge_ids:
        kbs = (
            await db.execute(select(KnowledgeBase).where(KnowledgeBase.id.in_(knowledge_ids)))
        ).scalars().all()
        for kb in kbs:
            if not audience_covers(kb.access_grants, group_grants):
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"Bound knowledge base '{kb.name}' is not visible to shared group "
                        f"'{group_name}' audience. Expand its permissions first."
                    ),
                )


# ---------------------------------------------------------------------------
# Model Groups
# ---------------------------------------------------------------------------


@router.get("/groups")
async def list_model_groups(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    user_group_ids = await get_user_group_ids(db, user.id)
    rows = (
        await db.execute(select(ModelGroup).order_by(ModelGroup.position.asc(), ModelGroup.name.asc()))
    ).scalars().all()
    models = (await db.execute(select(ModelRecord))).scalars().all()

    models_by_group: dict[str, list[str]] = {}
    for m in models:
        if m.group_id and has_access(user, m.user_id, m.access_grants, user_group_ids, "read"):
            models_by_group.setdefault(m.group_id, []).append(m.id)

    return [
        _serialize_group(g, models_by_group.get(g.id, []), user, user_group_ids)
        for g in rows
        if has_access(user, g.user_id, g.access_grants, user_group_ids, "read")
    ]


@router.post("/groups", status_code=status.HTTP_201_CREATED)
async def create_model_group(
    body: ModelGroupPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    await require_workspace_permission(db, user, "models")
    now = epoch_now()
    grants = normalize_access_grants(body.access_grants) if user.role == "admin" else []
    grp = ModelGroup(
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
async def reorder_model_groups(
    body: GroupReorderPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    user_group_ids = await get_user_group_ids(db, user.id)
    rows = (await db.execute(select(ModelGroup))).scalars().all()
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
async def update_model_group(
    group_id: str,
    body: ModelGroupPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    grp = (await db.execute(select(ModelGroup).where(ModelGroup.id == group_id))).scalar_one_or_none()
    if grp is None:
        raise HTTPException(status_code=404, detail="Model group not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, grp.user_id, grp.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to edit this group.")
    grp.name = body.name.strip()
    grp.description = body.description.strip()
    grp.position = body.position
    if body.access_grants is not None and user.role == "admin":
        next_grants = normalize_access_grants(body.access_grants)
        members = (
            await db.execute(select(ModelRecord).where(ModelRecord.group_id == group_id))
        ).scalars().all()
        for m in members:
            await _validate_model_for_shared_group(
                db, m.name, m.access_grants, m.knowledge_ids or [], grp.name, next_grants
            )
        grp.access_grants = next_grants
    grp.updated_at = epoch_now()
    await db.commit()
    mids = list(
        (await db.execute(select(ModelRecord.id).where(ModelRecord.group_id == grp.id))).scalars().all()
    )
    return _serialize_group(grp, mids, user, user_group_ids)


@router.put("/groups/{group_id}/access")
async def update_model_group_access(
    group_id: str,
    body: AccessGrantsPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Only administrators can publish agent groups.")
    grp = (await db.execute(select(ModelGroup).where(ModelGroup.id == group_id))).scalar_one_or_none()
    if grp is None:
        raise HTTPException(status_code=404, detail="Model group not found.")
    next_grants = normalize_access_grants(body.access_grants)
    members = (
        await db.execute(select(ModelRecord).where(ModelRecord.group_id == group_id))
    ).scalars().all()
    for m in members:
        await _validate_model_for_shared_group(
            db, m.name, m.access_grants, m.knowledge_ids or [], grp.name, next_grants
        )
    grp.access_grants = next_grants
    grp.updated_at = epoch_now()
    await db.commit()
    user_group_ids = await get_user_group_ids(db, user.id)
    return _serialize_group(grp, [m.id for m in members], user, user_group_ids)


@router.delete("/groups/{group_id}")
async def delete_model_group(
    group_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    grp = (await db.execute(select(ModelGroup).where(ModelGroup.id == group_id))).scalar_one_or_none()
    if grp is None:
        raise HTTPException(status_code=404, detail="Model group not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, grp.user_id, grp.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to delete this group.")
    await db.delete(grp)
    await db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Models / Agents
# ---------------------------------------------------------------------------


@router.get("/")
async def list_models(
    include_inactive: bool = False,
    page: int = 0,
    limit: int = 0,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Return governed custom models filtered by access_grants merged with upstream models."""
    user_group_ids = await get_user_group_ids(db, user.id)
    stmt = select(ModelRecord).order_by(ModelRecord.is_pinned.desc(), ModelRecord.name.asc())
    if not include_inactive:
        stmt = stmt.where(ModelRecord.is_active.is_(True))
    custom_rows = (await db.execute(stmt)).scalars().all()

    visible_custom = [
        m for m in custom_rows if has_access(user, m.user_id, m.access_grants, user_group_ids, "read")
    ]
    owner_names = await get_owner_names(db, {m.user_id or "" for m in visible_custom})
    catalog: dict[str, dict] = {
        m.id: _serialize_model(m, user, user_group_ids, owner_names) for m in visible_custom
    }

    conns = (
        await db.execute(select(ModelConnection).where(ModelConnection.is_active.is_(True)))
    ).scalars().all()
    for conn in conns:
        for item in conn.cached_models or []:
            mid = item.get("id")
            if mid and mid not in catalog:
                catalog[mid] = {
                    "id": mid,
                    "name": item.get("name") or mid,
                    "base_model_id": mid,
                    "connection_id": conn.id,
                    "group_id": None,
                    "description": f"Provider: {conn.name}",
                    "system_prompt": "",
                    "params": {},
                    "capabilities": {},
                    "knowledge_ids": [],
                    "tool_ids": [],
                    "skill_ids": [],
                    "mcp_server_ids": [],
                    "profile_image_url": None,
                    "access_grants": [
                        {"principal_type": "user", "principal_id": "*", "permission": "read"}
                    ],
                    "write_access": user.role == "admin",
                    "is_active": True,
                    "is_pinned": False,
                    "is_custom": False,
                }

    items = list(catalog.values())
    if limit > 0:
        start = max(0, (max(1, page) - 1) * limit)
        return items[start : start + limit]
    return items


@router.post("/", status_code=status.HTTP_201_CREATED)
async def upsert_model(
    body: ModelPayload,
    request: Request,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    user_group_ids = await get_user_group_ids(db, user.id)
    existing = (await db.execute(select(ModelRecord).where(ModelRecord.id == body.id))).scalar_one_or_none()

    if existing is None:
        await require_workspace_permission(db, user, "models")
    elif not has_access(user, existing.user_id, existing.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to modify this agent.")

    if body.access_grants is not None:
        next_grants = await validate_sharing_permissions(db, user, body.access_grants, "models")
    else:
        next_grants = normalize_access_grants(existing.access_grants if existing else [])

    if body.group_id:
        grp = (await db.execute(select(ModelGroup).where(ModelGroup.id == body.group_id))).scalar_one_or_none()
        if grp and is_shared_grants(grp.access_grants):
            await _validate_model_for_shared_group(
                db, body.name.strip(), next_grants, body.knowledge_ids, grp.name, grp.access_grants
            )

    if existing is None:
        rec = ModelRecord(
            id=body.id.strip(),
            name=body.name.strip(),
            base_model_id=body.base_model_id,
            connection_id=body.connection_id,
            group_id=body.group_id,
            user_id=user.id,
            description=body.description,
            system_prompt=body.system_prompt,
            params=body.params,
            capabilities=body.capabilities,
            knowledge_ids=body.knowledge_ids,
            tool_ids=body.tool_ids,
            skill_ids=body.skill_ids,
            mcp_server_ids=body.mcp_server_ids,
            profile_image_url=body.profile_image_url,
            access_grants=next_grants,
            is_active=body.is_active,
            is_pinned=body.is_pinned,
            created_at=now,
            updated_at=now,
        )
        db.add(rec)
        action = "models.create"
    else:
        rec = existing
        rec.name = body.name.strip()
        rec.base_model_id = body.base_model_id
        rec.connection_id = body.connection_id
        rec.group_id = body.group_id
        rec.description = body.description
        rec.system_prompt = body.system_prompt
        rec.params = body.params
        rec.capabilities = body.capabilities
        rec.knowledge_ids = body.knowledge_ids
        rec.tool_ids = body.tool_ids
        rec.skill_ids = body.skill_ids
        rec.mcp_server_ids = body.mcp_server_ids
        rec.profile_image_url = body.profile_image_url
        if body.access_grants is not None:
            rec.access_grants = next_grants
        rec.is_active = body.is_active
        rec.is_pinned = body.is_pinned
        rec.updated_at = now
        action = "models.update"

    await db.flush()
    max_ver = (
        await db.execute(select(func.max(ModelVersion.version_num)).where(ModelVersion.model_id == rec.id))
    ).scalar_one() or 0
    db.add(
        ModelVersion(
            model_id=rec.id,
            version_num=max_ver + 1,
            snapshot=_serialize_model(rec),
            commit_message=body.commit_message.strip(),
            created_by=user.id,
            created_at=now,
        )
    )
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="workspace",
        module="models",
        action=action,
        summary=f"Saved model {rec.name} (v{max_ver + 1})",
        target_type="model",
        target_id=rec.id,
    )
    await db.commit()
    owner_names = await get_owner_names(db, {rec.user_id or ""})
    return _serialize_model(rec, user, user_group_ids, owner_names)


class ModelReorderPayload(BaseModel):
    model_ids: list[str] = Field(default_factory=list)


class ModelBatchVisibilityPayload(BaseModel):
    is_active: bool


@router.post("/reorder")
async def reorder_models(
    body: ModelReorderPayload,
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(ModelRecord))).scalars().all()
    by_id = {m.id: m for m in rows}
    now = epoch_now()
    for idx, mid in enumerate(body.model_ids):
        rec = by_id.get(mid)
        if rec is not None:
            rec.position = idx
            rec.updated_at = now
    await db.commit()
    return {"status": "ok"}


@router.post("/visibility")
async def batch_set_model_visibility(
    body: ModelBatchVisibilityPayload,
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(ModelRecord))).scalars().all()
    now = epoch_now()
    for rec in rows:
        rec.is_active = body.is_active
        rec.updated_at = now
    await db.commit()
    return {"status": "ok", "count": len(rows), "is_active": body.is_active}


@router.post("/reset-all")
async def reset_base_model_overrides(
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    """Reset position and active state on all models back to default."""
    rows = (await db.execute(select(ModelRecord))).scalars().all()
    now = epoch_now()
    for rec in rows:
        rec.is_active = True
        rec.position = 0
        rec.updated_at = now
    await db.commit()
    return {"status": "ok", "count": len(rows)}


@router.put("/{model_id:path}/access")
async def update_model_access(
    model_id: str,
    body: AccessGrantsPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ModelRecord).where(ModelRecord.id == model_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Model not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to update permissions.")

    next_grants = await validate_sharing_permissions(db, user, body.access_grants, "models")
    removed_from_groups: list[str] = []
    if rec.group_id:
        grp = (await db.execute(select(ModelGroup).where(ModelGroup.id == rec.group_id))).scalar_one_or_none()
        if grp and is_shared_grants(grp.access_grants) and not audience_covers(next_grants, grp.access_grants):
            removed_from_groups.append(grp.name)
            rec.group_id = None

    rec.access_grants = next_grants
    rec.updated_at = epoch_now()
    await db.commit()
    owner_names = await get_owner_names(db, {rec.user_id or ""})
    payload = _serialize_model(rec, user, user_group_ids, owner_names)
    payload["removed_from_groups"] = removed_from_groups
    return payload


@router.get("/{model_id:path}/versions")
async def list_model_versions(
    model_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ModelRecord).where(ModelRecord.id == model_id))).scalar_one_or_none()
    if rec is not None:
        user_group_ids = await get_user_group_ids(db, user.id)
        if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "read"):
            raise HTTPException(status_code=403, detail="Access denied.")
    rows = (
        await db.execute(
            select(ModelVersion)
            .where(ModelVersion.model_id == model_id)
            .order_by(ModelVersion.version_num.desc())
            .limit(30)
        )
    ).scalars().all()
    author_names = await get_owner_names(db, {v.created_by or "" for v in rows})
    return [
        {
            "id": v.id,
            "version_num": v.version_num,
            "snapshot": v.snapshot,
            "commit_message": v.commit_message or "",
            "created_by": v.created_by,
            "created_by_name": author_names.get(v.created_by or "", ""),
            "created_at": v.created_at,
        }
        for v in rows
    ]


@router.post("/{model_id:path}/versions/{version_id}/promote")
async def promote_model_version(
    model_id: str,
    version_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ModelRecord).where(ModelRecord.id == model_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Model not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to promote model version.")
    ver = (
        await db.execute(
            select(ModelVersion).where(ModelVersion.id == version_id, ModelVersion.model_id == model_id)
        )
    ).scalar_one_or_none()
    if ver is None:
        raise HTTPException(status_code=404, detail="Version not found.")

    snap = ver.snapshot or {}
    now = epoch_now()
    rec.name = snap.get("name", rec.name)
    rec.base_model_id = snap.get("base_model_id", rec.base_model_id)
    rec.description = snap.get("description", rec.description)
    rec.system_prompt = snap.get("system_prompt", rec.system_prompt)
    rec.params = snap.get("params", rec.params)
    rec.capabilities = snap.get("capabilities", rec.capabilities)
    rec.knowledge_ids = snap.get("knowledge_ids", rec.knowledge_ids)
    rec.tool_ids = snap.get("tool_ids", rec.tool_ids)
    rec.skill_ids = snap.get("skill_ids", rec.skill_ids)
    rec.mcp_server_ids = snap.get("mcp_server_ids", rec.mcp_server_ids)
    rec.profile_image_url = snap.get("profile_image_url", rec.profile_image_url)
    rec.updated_at = now
    await db.flush()

    max_ver = (
        await db.execute(select(func.max(ModelVersion.version_num)).where(ModelVersion.model_id == rec.id))
    ).scalar_one() or 0
    db.add(
        ModelVersion(
            model_id=rec.id,
            version_num=max_ver + 1,
            snapshot=_serialize_model(rec),
            commit_message=f"Restored from v{ver.version_num}",
            created_by=user.id,
            created_at=now,
        )
    )
    await db.commit()
    owner_names = await get_owner_names(db, {rec.user_id or ""})
    return _serialize_model(rec, user, user_group_ids, owner_names)


@router.delete("/{model_id:path}")
async def delete_model(
    model_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ModelRecord).where(ModelRecord.id == model_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Model not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to delete this model.")
    await db.delete(rec)
    await db.commit()
    return {"status": "ok"}
