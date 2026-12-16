"""Role-based access control and polymorphic resource ACL helpers."""

from __future__ import annotations

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.auth import AccessGrant, GroupMember, User, UserGroup

DEFAULT_USER_PERMISSIONS: dict = {
    "workspace": {
        "models": False,
        "knowledge": False,
        "prompts": True,
        "tools": False,
        "skills": False,
        "apps": False,
    },
    "sharing": {
        "models": False,
        "knowledge": False,
        "prompts": True,
        "skills": False,
        "tools": False,
        "apps": False,
        "public_models": False,
        "public_knowledge": False,
        "public_prompts": False,
        "public_skills": False,
        "public_tools": False,
        "public_apps": False,
    },
    "chat": {
        "file_upload": True,
        "temporary": True,
        "share": True,
        "export": True,
        "web_search": True,
    },
    "features": {
        "channels": True,
        "notes": True,
        "calendar": True,
        "automations": True,
    },
}


def _deep_merge_or(base: dict, override: dict) -> dict:
    """Merge permission dictionaries using logical OR for booleans."""
    merged = {k: (dict(v) if isinstance(v, dict) else v) for k, v in base.items()}
    for key, val in (override or {}).items():
        if isinstance(val, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge_or(merged[key], val)
        elif isinstance(val, bool) and isinstance(merged.get(key), bool):
            merged[key] = merged[key] or val
        else:
            merged[key] = val
    return merged


async def get_user_group_ids(db: AsyncSession, user_id: str) -> list[str]:
    res = await db.execute(select(GroupMember.group_id).where(GroupMember.user_id == user_id))
    return list(res.scalars().all())


async def get_effective_permissions(db: AsyncSession, user: User) -> dict:
    """Compute effective permissions from default policy + user's groups."""
    if user.role == "admin":
        return {
            "workspace": {
                "models": True,
                "knowledge": True,
                "prompts": True,
                "tools": True,
                "skills": True,
                "apps": True,
            },
            "sharing": {
                "models": True,
                "knowledge": True,
                "prompts": True,
                "skills": True,
                "tools": True,
                "apps": True,
                "public_models": True,
                "public_knowledge": True,
                "public_prompts": True,
                "public_skills": True,
                "public_tools": True,
                "public_apps": True,
            },
            "chat": {
                "file_upload": True,
                "temporary": True,
                "share": True,
                "export": True,
                "web_search": True,
            },
            "features": {
                "channels": True,
                "notes": True,
                "calendar": True,
                "automations": True,
            },
        }

    perms = _deep_merge_or({}, DEFAULT_USER_PERMISSIONS)
    res = await db.execute(
        select(UserGroup.permissions)
        .join(GroupMember, GroupMember.group_id == UserGroup.id)
        .where(GroupMember.user_id == user.id)
    )
    for group_perms in res.scalars().all():
        if isinstance(group_perms, dict):
            perms = _deep_merge_or(perms, group_perms)
    return perms


async def has_resource_access(
    db: AsyncSession,
    user: User,
    resource_type: str,
    resource_id: str,
    permission: str = "read",
    owner_id: str | None = None,
) -> bool:
    """Check whether a user has read or write access to a resource."""
    if user.role == "admin":
        return True
    if owner_id and owner_id == user.id:
        return True

    allowed_perms = {"write"} if permission == "write" else {"read", "write"}
    group_ids = await get_user_group_ids(db, user.id)

    conditions = [
        (AccessGrant.principal_type == "all") & (AccessGrant.principal_id == "*"),
        (AccessGrant.principal_type == "user") & (AccessGrant.principal_id == user.id),
    ]
    if group_ids:
        conditions.append(
            (AccessGrant.principal_type == "group") & (AccessGrant.principal_id.in_(group_ids))
        )

    res = await db.execute(
        select(AccessGrant.id)
        .where(
            AccessGrant.resource_type == resource_type,
            AccessGrant.resource_id == resource_id,
            AccessGrant.permission.in_(allowed_perms),
            or_(*conditions),
        )
        .limit(1)
    )
    return res.scalar_one_or_none() is not None
