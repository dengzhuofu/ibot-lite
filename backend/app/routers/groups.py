"""Enterprise user group management routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_operation_log
from app.core.database import get_db
from app.core.security import get_admin_user, get_verified_user
from app.models.auth import GroupMember, SystemConfig, User, UserGroup
from app.models.base import epoch_now
from app.schemas.auth import (
    GroupCreateRequest,
    GroupMembersUpdateRequest,
    GroupResponse,
    GroupUpdateRequest,
)

router = APIRouter()

DEFAULT_USER_PERMISSIONS: dict[str, dict[str, bool]] = {
    "workspace": {
        "models": True,
        "knowledge": True,
        "prompts": True,
        "skills": True,
        "apps": True,
        "tools": False,
    },
    "sharing": {
        "models": True,
        "knowledge": True,
        "prompts": True,
        "skills": True,
        "apps": False,
        "tools": False,
        "public_models": False,
        "public_knowledge": False,
        "public_prompts": False,
        "public_skills": False,
        "public_apps": False,
        "public_tools": False,
    },
    "chat": {
        "file_upload": True,
        "web_search": True,
        "temporary": True,
    },
}


@router.get("/default-permissions")
async def get_default_permissions(
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "default_user_permissions"))
    ).scalar_one_or_none()
    if row and isinstance(row.value, dict):
        return row.value
    return DEFAULT_USER_PERMISSIONS


@router.put("/default-permissions")
async def update_default_permissions(
    body: dict,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "default_user_permissions"))
    ).scalar_one_or_none()
    if row is None:
        db.add(SystemConfig(key="default_user_permissions", value=body, updated_at=now))
    else:
        row.value = body
        row.updated_at = now
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="update",
        module="groups",
        action="groups.default_permissions_updated",
        summary="Updated default user permissions",
        detail=body,
    )
    await db.commit()
    return body


async def _serialize_group(db: AsyncSession, group: UserGroup) -> GroupResponse:
    res = await db.execute(select(GroupMember.user_id).where(GroupMember.group_id == group.id))
    member_ids = list(res.scalars().all())
    return GroupResponse(
        id=group.id,
        name=group.name,
        description=group.description,
        parent_group_id=group.parent_group_id,
        permissions=group.permissions or {},
        member_ids=member_ids,
        created_at=group.created_at,
        updated_at=group.updated_at,
    )


@router.get("/directory")
async def list_group_directory(
    _user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Lightweight read-only user group directory for sharing & access-control pickers."""
    rows = (await db.execute(select(UserGroup).order_by(UserGroup.name.asc()))).scalars().all()
    out = []
    for g in rows:
        mids = list(
            (await db.execute(select(GroupMember.user_id).where(GroupMember.group_id == g.id)))
            .scalars()
            .all()
        )
        out.append(
            {
                "id": g.id,
                "name": g.name,
                "description": g.description,
                "member_count": len(mids),
            }
        )
    return out


@router.get("/", response_model=list[GroupResponse])
async def list_groups(
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (await db.execute(select(UserGroup).order_by(UserGroup.name.asc()))).scalars().all()
    return [await _serialize_group(db, g) for g in rows]


@router.post("/", response_model=GroupResponse, status_code=status.HTTP_201_CREATED)
async def create_group(
    body: GroupCreateRequest,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    existing = (
        await db.execute(select(UserGroup).where(UserGroup.name == body.name.strip()))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A group with this name already exists.",
        )

    now = epoch_now()
    group = UserGroup(
        name=body.name.strip(),
        description=body.description.strip(),
        parent_group_id=body.parent_group_id,
        permissions=body.permissions,
        created_by=admin.id,
        created_at=now,
        updated_at=now,
    )
    db.add(group)
    await db.flush()
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="groups",
        action="groups.create",
        summary=f"Created group {group.name}",
        target_type="group",
        target_id=group.id,
    )
    await db.commit()
    return await _serialize_group(db, group)


@router.patch("/{group_id}", response_model=GroupResponse)
async def update_group(
    group_id: str,
    body: GroupUpdateRequest,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    group = (await db.execute(select(UserGroup).where(UserGroup.id == group_id))).scalar_one_or_none()
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group not found.")

    if body.name is not None:
        group.name = body.name.strip()
    if body.description is not None:
        group.description = body.description.strip()
    if body.parent_group_id is not None:
        next_parent = body.parent_group_id or None
        if next_parent == group_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A group cannot be its own parent.",
            )
        if next_parent:
            # Guard against ancestor cycles
            all_groups = {
                g.id: g.parent_group_id
                for g in (await db.execute(select(UserGroup))).scalars().all()
            }
            cursor: str | None = next_parent
            visited: set[str] = {group_id}
            while cursor:
                if cursor in visited:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Cyclic parent group hierarchy is not allowed.",
                    )
                visited.add(cursor)
                cursor = all_groups.get(cursor)
        group.parent_group_id = next_parent
    if body.permissions is not None:
        group.permissions = body.permissions
    group.updated_at = epoch_now()

    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="groups",
        action="groups.update",
        summary=f"Updated group {group.name}",
        target_type="group",
        target_id=group.id,
    )
    await db.commit()
    return await _serialize_group(db, group)


@router.put("/{group_id}/members", response_model=GroupResponse)
async def set_group_members(
    group_id: str,
    body: GroupMembersUpdateRequest,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    group = (await db.execute(select(UserGroup).where(UserGroup.id == group_id))).scalar_one_or_none()
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group not found.")

    await db.execute(delete(GroupMember).where(GroupMember.group_id == group_id))
    now = epoch_now()
    for uid in dict.fromkeys(body.user_ids):
        db.add(GroupMember(group_id=group_id, user_id=uid, created_at=now))

    group.updated_at = now
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="groups",
        action="groups.members_updated",
        summary=f"Updated members of group {group.name} ({len(body.user_ids)} members)",
        target_type="group",
        target_id=group.id,
    )
    await db.commit()
    return await _serialize_group(db, group)


@router.delete("/{group_id}")
async def delete_group(
    group_id: str,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    group = (await db.execute(select(UserGroup).where(UserGroup.id == group_id))).scalar_one_or_none()
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group not found.")

    name = group.name
    await db.delete(group)
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="groups",
        action="groups.delete",
        summary=f"Deleted group {name}",
        target_type="group",
        target_id=group_id,
    )
    await db.commit()
    return {"status": "ok"}
