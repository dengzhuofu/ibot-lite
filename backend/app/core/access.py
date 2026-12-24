"""Unified resource access_grants RBAC, shared-group audience validation, and schema upgrades."""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.rbac import get_effective_permissions as rbac_get_effective_permissions
from app.models.auth import GroupMember, User, UserGroup


def normalize_access_grants(grants: list[dict[str, Any]] | None) -> list[dict[str, str]]:
    """Deduplicate and sanitize access_grants entries."""
    if not isinstance(grants, list):
        return []
    seen: dict[tuple[str, str, str], dict[str, str]] = {}
    for g in grants:
        if not isinstance(g, dict):
            continue
        ptype = str(g.get("principal_type") or "").strip()
        pid = str(g.get("principal_id") or "").strip()
        perm = str(g.get("permission") or "read").strip()
        if ptype not in ("user", "group", "anyone") or not pid or perm not in ("read", "write"):
            continue
        seen[(ptype, pid, perm)] = {
            "principal_type": ptype,
            "principal_id": pid,
            "permission": perm,
        }
    return list(seen.values())


def is_public_grants(grants: list[dict[str, Any]] | None) -> bool:
    for g in grants or []:
        if (
            g.get("principal_type") in ("user", "anyone")
            and g.get("principal_id") == "*"
            and g.get("permission") in ("read", "write")
        ):
            return True
    return False


def is_shared_grants(grants: list[dict[str, Any]] | None) -> bool:
    return len(normalize_access_grants(grants)) > 0


async def get_user_group_ids(db: AsyncSession, user_id: str) -> set[str]:
    rows = (
        await db.execute(select(GroupMember.group_id).where(GroupMember.user_id == user_id))
    ).scalars().all()
    return set(rows)


async def get_user_group_names(db: AsyncSession, user_id: str) -> set[str]:
    rows = (
        await db.execute(
            select(UserGroup.name)
            .join(GroupMember, GroupMember.group_id == UserGroup.id)
            .where(GroupMember.user_id == user_id)
        )
    ).scalars().all()
    return {str(name).strip().lower() for name in rows if name}


async def get_effective_permissions(db: AsyncSession, user: User) -> dict[str, Any]:
    """Compute merged RBAC permission dictionary from default policy + user's groups."""
    return await rbac_get_effective_permissions(db, user)


async def require_workspace_permission(db: AsyncSession, user: User, resource_key: str) -> None:
    """Enforce workspace.<resource_key> permission for non-admin users."""
    if user.role == "admin":
        return
    perms = await rbac_get_effective_permissions(db, user)
    if not (perms.get("workspace") or {}).get(resource_key, False):
        raise HTTPException(
            status_code=403,
            detail=f"Permission 'workspace.{resource_key}' is required for this action.",
        )


async def validate_sharing_permissions(
    db: AsyncSession,
    user: User,
    grants: list[dict[str, Any]] | None,
    resource_key: str,
) -> list[dict[str, str]]:
    """Normalize grants and verify user holds sharing.<resource_key> / public_<resource_key>."""
    cleaned = normalize_access_grants(grants)
    if user.role == "admin" or not cleaned:
        return cleaned
    perms = await rbac_get_effective_permissions(db, user)
    sharing = perms.get("sharing") or {}
    if not sharing.get(resource_key, False):
        raise HTTPException(
            status_code=403,
            detail=f"Permission 'sharing.{resource_key}' is required to share this resource.",
        )
    if is_public_grants(cleaned) and not sharing.get(f"public_{resource_key}", False):
        raise HTTPException(
            status_code=403,
            detail=f"Permission 'sharing.public_{resource_key}' is required for public sharing.",
        )
    return cleaned


def has_access(
    user: User,
    owner_id: str | None,
    grants: list[dict[str, Any]] | None,
    user_group_ids: set[str],
    permission: str = "read",
) -> bool:
    """Return True if user holds the requested permission on a workspace resource."""
    if user.role == "admin":
        return True
    if owner_id and owner_id == user.id:
        return True

    allowed_perms = ("read", "write") if permission == "read" else ("write",)
    for g in grants or []:
        if g.get("permission") not in allowed_perms:
            continue
        ptype = g.get("principal_type")
        pid = g.get("principal_id")
        if ptype in ("user", "anyone") and pid == "*":
            return True
        if ptype == "user" and pid == user.id:
            return True
        if ptype == "group" and pid in user_group_ids:
            return True
    return False


def audience_covers(
    item_grants: list[dict[str, Any]] | None,
    group_grants: list[dict[str, Any]] | None,
) -> bool:
    """Validate that an item's visibility covers every principal in a shared group's audience."""
    req = normalize_access_grants(group_grants)
    if not req:
        return True

    have = normalize_access_grants(item_grants)
    if is_public_grants(have):
        return True
    if is_public_grants(req):
        return False

    have_pairs = {(g["principal_type"], g["principal_id"]) for g in have}
    for g in req:
        if (g["principal_type"], g["principal_id"]) not in have_pairs:
            return False
    return True


async def get_owner_names(db: AsyncSession, owner_ids: set[str]) -> dict[str, str]:
    clean = [uid for uid in owner_ids if uid]
    if not clean:
        return {}
    rows = (await db.execute(select(User.id, User.name).where(User.id.in_(clean)))).all()
    return {uid: name for uid, name in rows}


async def ensure_schema_upgrades(engine: AsyncEngine) -> None:
    """Apply idempotent DDL upgrades for access_grants, versioning, Web Apps, and workspace fields."""
    ddl_statements = [
        "ALTER TABLE model_groups ADD COLUMN IF NOT EXISTS user_id VARCHAR(64) REFERENCES users(id) ON DELETE SET NULL;",
        "ALTER TABLE model_groups ADD COLUMN IF NOT EXISTS access_grants JSONB NOT NULL DEFAULT '[]'::jsonb;",
        "ALTER TABLE model_connections ADD COLUMN IF NOT EXISTS config JSONB NOT NULL DEFAULT '{}'::jsonb;",
        "ALTER TABLE models ADD COLUMN IF NOT EXISTS access_grants JSONB NOT NULL DEFAULT '[]'::jsonb;",
        "ALTER TABLE models ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0;",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS api_key VARCHAR(128);",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_api_key ON users (api_key) WHERE api_key IS NOT NULL;",
        "ALTER TABLE model_versions ADD COLUMN IF NOT EXISTS commit_message TEXT NOT NULL DEFAULT '';",
        "ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS access_grants JSONB NOT NULL DEFAULT '[]'::jsonb;",
        "ALTER TABLE knowledge_bases ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb;",
        "ALTER TABLE mcp_servers ADD COLUMN IF NOT EXISTS access_grants JSONB NOT NULL DEFAULT '[]'::jsonb;",
        "ALTER TABLE tools ADD COLUMN IF NOT EXISTS access_grants JSONB NOT NULL DEFAULT '[]'::jsonb;",
        "ALTER TABLE tools ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb;",
        "ALTER TABLE skills ADD COLUMN IF NOT EXISTS access_grants JSONB NOT NULL DEFAULT '[]'::jsonb;",
        "ALTER TABLE skills ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb;",
        "ALTER TABLE prompts ADD COLUMN IF NOT EXISTS access_grants JSONB NOT NULL DEFAULT '[]'::jsonb;",
        "ALTER TABLE prompts ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;",
        "ALTER TABLE prompts ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;",
        "ALTER TABLE prompts ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb;",
        "ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS status_history JSONB NOT NULL DEFAULT '[]'::jsonb;",
        """
        CREATE TABLE IF NOT EXISTS resource_versions (
            id VARCHAR(64) PRIMARY KEY,
            resource_type VARCHAR(32) NOT NULL,
            resource_id VARCHAR(128) NOT NULL,
            version_num INTEGER NOT NULL DEFAULT 1,
            snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
            commit_message TEXT NOT NULL DEFAULT '',
            created_by VARCHAR(64) REFERENCES users(id) ON DELETE SET NULL,
            created_at BIGINT NOT NULL
        );
        """,
        "CREATE INDEX IF NOT EXISTS ix_resource_versions_lookup ON resource_versions (resource_type, resource_id, version_num DESC);",
        """
        CREATE TABLE IF NOT EXISTS web_app_groups (
            id VARCHAR(64) PRIMARY KEY,
            user_id VARCHAR(64) REFERENCES users(id) ON DELETE SET NULL,
            name VARCHAR(128) NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            position INTEGER NOT NULL DEFAULT 0,
            access_grants JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_at BIGINT NOT NULL,
            updated_at BIGINT NOT NULL
        );
        """,
        """
        CREATE TABLE IF NOT EXISTS web_apps (
            id VARCHAR(64) PRIMARY KEY,
            user_id VARCHAR(64) REFERENCES users(id) ON DELETE SET NULL,
            group_id VARCHAR(64) REFERENCES web_app_groups(id) ON DELETE SET NULL,
            name VARCHAR(128) NOT NULL,
            url TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            icon_url TEXT,
            show_in_sidebar BOOLEAN NOT NULL DEFAULT TRUE,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            position INTEGER NOT NULL DEFAULT 0,
            access_grants JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_at BIGINT NOT NULL,
            updated_at BIGINT NOT NULL
        );
        """,
        """
        CREATE TABLE IF NOT EXISTS web_app_sidebar_prefs (
            user_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            app_id VARCHAR(64) NOT NULL REFERENCES web_apps(id) ON DELETE CASCADE,
            in_sidebar BOOLEAN NOT NULL DEFAULT TRUE,
            updated_at BIGINT NOT NULL,
            PRIMARY KEY (user_id, app_id)
        );
        """,
        """
        CREATE TABLE IF NOT EXISTS model_usage_logs (
            id VARCHAR(64) PRIMARY KEY,
            user_id VARCHAR(64) REFERENCES users(id) ON DELETE SET NULL,
            model_id VARCHAR(128) NOT NULL,
            base_model_id VARCHAR(128),
            chat_id VARCHAR(128),
            message_id VARCHAR(64),
            source VARCHAR(32) NOT NULL DEFAULT 'chat',
            input_tokens BIGINT NOT NULL DEFAULT 0,
            output_tokens BIGINT NOT NULL DEFAULT 0,
            total_tokens BIGINT NOT NULL DEFAULT 0,
            has_usage BOOLEAN NOT NULL DEFAULT FALSE,
            created_at BIGINT NOT NULL
        );
        """,
        "CREATE INDEX IF NOT EXISTS ix_model_usage_logs_created_at ON model_usage_logs (created_at);",
        "CREATE INDEX IF NOT EXISTS ix_model_usage_logs_model_created ON model_usage_logs (model_id, created_at);",
        "CREATE INDEX IF NOT EXISTS ix_model_usage_logs_user_created ON model_usage_logs (user_id, created_at);",
        "CREATE INDEX IF NOT EXISTS ix_model_usage_logs_source_created ON model_usage_logs (source, created_at);",
        "CREATE INDEX IF NOT EXISTS ix_model_usage_logs_message_id ON model_usage_logs (message_id);",
        """
        INSERT INTO model_usage_logs (
            id, user_id, model_id, base_model_id, chat_id, message_id,
            source, input_tokens, output_tokens, total_tokens, has_usage, created_at
        )
        SELECT
            'bf_' || cm.id,
            c.user_id,
            COALESCE(NULLIF(cm.model_id, ''), NULLIF(c.model_id, ''), 'unknown'),
            m.base_model_id,
            cm.chat_id,
            cm.id,
            'chat',
            COALESCE((cm.usage->>'prompt_tokens')::bigint, (cm.usage->>'input_tokens')::bigint, 0),
            COALESCE((cm.usage->>'completion_tokens')::bigint, (cm.usage->>'output_tokens')::bigint, 0),
            COALESCE(
                NULLIF((cm.usage->>'total_tokens')::bigint, 0),
                COALESCE((cm.usage->>'prompt_tokens')::bigint, (cm.usage->>'input_tokens')::bigint, 0)
                + COALESCE((cm.usage->>'completion_tokens')::bigint, (cm.usage->>'output_tokens')::bigint, 0)
            ),
            (
                COALESCE((cm.usage->>'total_tokens')::bigint, 0) > 0
                OR COALESCE((cm.usage->>'prompt_tokens')::bigint, 0) > 0
                OR COALESCE((cm.usage->>'completion_tokens')::bigint, 0) > 0
            ),
            cm.created_at
        FROM chat_messages cm
        JOIN chats c ON c.id = cm.chat_id
        LEFT JOIN models m ON m.id = COALESCE(NULLIF(cm.model_id, ''), c.model_id)
        WHERE cm.role = 'assistant'
          AND NOT EXISTS (
              SELECT 1 FROM model_usage_logs l WHERE l.message_id = cm.id
          );
        """,
    ]
    async with engine.begin() as conn:
        for stmt in ddl_statements:
            await conn.execute(text(stmt))
