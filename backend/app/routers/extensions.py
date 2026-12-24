"""Extension routes: MCP servers, Python Tools/Valves, Functions, Skills bundles, Prompts, Versions, Memories."""

from __future__ import annotations

import base64
import io
import json
import re
import uuid
import zipfile
from typing import Any
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import (
    get_owner_names,
    get_user_group_ids,
    has_access,
    normalize_access_grants,
    require_workspace_permission,
    validate_sharing_permissions,
)
from app.core.audit import record_operation_log
from app.core.database import get_db
from app.core.security import get_admin_user, get_verified_user
from app.models.auth import User
from app.models.base import epoch_now
from app.models.extensions import (
    FunctionRecord,
    McpServer,
    MemoryRecord,
    PromptRecord,
    ResourceVersion,
    SkillRecord,
    ToolRecord,
)
from app.models.knowledge import FileRecord
from app.services.mcp_client import discover_mcp_tools, invoke_mcp_tool
from app.services.python_runner import (
    execute_python_tool,
    extract_tool_specs,
    extract_valves_spec,
    run_subagent_task,
)

router = APIRouter()


async def _record_resource_version(
    db: AsyncSession,
    resource_type: str,
    resource_id: str,
    snapshot: dict[str, Any],
    user_id: str,
    commit_message: str = "",
) -> int:
    max_ver = (
        await db.execute(
            select(func.max(ResourceVersion.version_num)).where(
                ResourceVersion.resource_type == resource_type,
                ResourceVersion.resource_id == resource_id,
            )
        )
    ).scalar_one() or 0
    next_ver = max_ver + 1
    db.add(
        ResourceVersion(
            resource_type=resource_type,
            resource_id=resource_id,
            version_num=next_ver,
            snapshot=snapshot,
            commit_message=commit_message.strip(),
            created_by=user_id,
            created_at=epoch_now(),
        )
    )
    return next_ver


async def _list_resource_versions(
    db: AsyncSession, resource_type: str, resource_id: str
) -> list[dict[str, Any]]:
    rows = (
        await db.execute(
            select(ResourceVersion)
            .where(
                ResourceVersion.resource_type == resource_type,
                ResourceVersion.resource_id == resource_id,
            )
            .order_by(ResourceVersion.version_num.desc())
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


# ---------------------------------------------------------------------------
# MCP Servers
# ---------------------------------------------------------------------------


class AccessGrantsPayload(BaseModel):
    access_grants: list[dict] = Field(default_factory=list)


class McpServerPayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    url: str = Field(min_length=4)
    transport: str = "streamable_http"
    auth_type: str = "bearer"
    auth_token: str = ""
    headers: dict[str, str] = Field(default_factory=dict)
    require_approval: bool = False
    is_active: bool = True
    access_grants: list[dict] = Field(default_factory=list)


class McpTestPayload(BaseModel):
    url: str = Field(min_length=4)
    auth_type: str = "bearer"
    auth_token: str = ""
    headers: dict[str, str] = Field(default_factory=dict)


class McpInvokePayload(BaseModel):
    tool_name: str
    arguments: dict[str, Any] = Field(default_factory=dict)


def _effective_mcp_headers(auth_type: str, auth_token: str, headers: dict[str, str] | None) -> tuple[str, dict[str, str]]:
    extra = {str(k): str(v) for k, v in (headers or {}).items() if str(k).strip()}
    token = auth_token.strip() if auth_type == "bearer" else ""
    return token, extra


def _serialize_mcp(
    m: McpServer,
    user: User | None = None,
    user_group_ids: set[str] | None = None,
) -> dict:
    grants = normalize_access_grants(m.access_grants)
    return {
        "id": m.id,
        "name": m.name,
        "url": m.url,
        "transport": m.transport,
        "auth_type": m.auth_type,
        "has_token": bool(m.auth_token),
        "headers": m.headers or {},
        "require_approval": m.require_approval,
        "cached_tools": m.cached_tools or [],
        "is_active": m.is_active,
        "access_grants": grants,
        "write_access": (
            has_access(user, m.created_by, grants, user_group_ids or set(), "write")
            if user is not None
            else True
        ),
        "created_at": m.created_at,
        "updated_at": m.updated_at,
    }


@router.get("/mcp")
async def list_mcp_servers(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    user_group_ids = await get_user_group_ids(db, user.id)
    rows = (await db.execute(select(McpServer).order_by(McpServer.name.asc()))).scalars().all()
    return [
        _serialize_mcp(m, user, user_group_ids)
        for m in rows
        if has_access(user, m.created_by, m.access_grants, user_group_ids, "read")
    ]


@router.post("/mcp/test")
async def test_mcp_connection(
    body: McpTestPayload,
    _admin: User = Depends(get_admin_user),
):
    token, extra = _effective_mcp_headers(body.auth_type, body.auth_token, body.headers)
    try:
        tools = await discover_mcp_tools(body.url.strip(), auth_token=token, extra_headers=extra)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"MCP connection failed: {exc}") from exc
    return {"ok": True, "count": len(tools), "tools": tools}


@router.post("/mcp", status_code=status.HTTP_201_CREATED)
async def create_mcp_server(
    body: McpServerPayload,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    srv = McpServer(
        name=body.name.strip(),
        url=body.url.strip(),
        transport=body.transport,
        auth_type=body.auth_type,
        auth_token=body.auth_token.strip(),
        headers=body.headers,
        require_approval=body.require_approval,
        is_active=body.is_active,
        access_grants=normalize_access_grants(body.access_grants),
        created_by=admin.id,
        created_at=now,
        updated_at=now,
    )
    token, extra = _effective_mcp_headers(srv.auth_type, srv.auth_token, srv.headers)
    try:
        srv.cached_tools = await discover_mcp_tools(srv.url, auth_token=token, extra_headers=extra)
    except Exception:
        srv.cached_tools = []
    db.add(srv)
    await db.flush()
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="integrations",
        module="mcp",
        action="mcp.create",
        summary=f"Registered MCP server {srv.name}",
        target_type="mcp_server",
        target_id=srv.id,
    )
    await db.commit()
    return _serialize_mcp(srv)


@router.post("/mcp/{server_id}/sync")
async def sync_mcp_server(
    server_id: str,
    _user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    srv = (await db.execute(select(McpServer).where(McpServer.id == server_id))).scalar_one_or_none()
    if srv is None:
        raise HTTPException(status_code=404, detail="MCP server not found.")
    token, extra = _effective_mcp_headers(srv.auth_type, srv.auth_token, srv.headers)
    try:
        tools = await discover_mcp_tools(srv.url, auth_token=token, extra_headers=extra)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"MCP sync failed: {exc}") from exc
    srv.cached_tools = tools
    srv.updated_at = epoch_now()
    await db.commit()
    return {"status": "ok", "count": len(tools), "tools": tools}


@router.post("/mcp/{server_id}/invoke")
async def invoke_mcp_server_tool(
    server_id: str,
    body: McpInvokePayload,
    request: Request,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    srv = (await db.execute(select(McpServer).where(McpServer.id == server_id))).scalar_one_or_none()
    if srv is None or not srv.is_active:
        raise HTTPException(status_code=404, detail="Active MCP server not found.")
    token, extra = _effective_mcp_headers(srv.auth_type, srv.auth_token, srv.headers)
    try:
        result = await invoke_mcp_tool(
            srv.url,
            body.tool_name,
            body.arguments,
            auth_token=token,
            extra_headers=extra,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"MCP invoke failed: {exc}") from exc
    await record_operation_log(
        db,
        request=request,
        user_id=user.id,
        user_email=user.email,
        category="mcp",
        module="mcp",
        action="mcp.tool_call",
        summary=f"Called {srv.name}:{body.tool_name}",
        target_type="mcp_server",
        target_id=srv.id,
    )
    await db.commit()
    return {"result": result}


class McpPatchPayload(BaseModel):
    name: str | None = None
    url: str | None = None
    transport: str | None = None
    auth_type: str | None = None
    auth_token: str | None = None
    headers: dict[str, str] | None = None
    require_approval: bool | None = None
    is_active: bool | None = None


@router.patch("/mcp/{server_id}")
async def update_mcp_server(
    server_id: str,
    body: McpPatchPayload,
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    srv = (await db.execute(select(McpServer).where(McpServer.id == server_id))).scalar_one_or_none()
    if srv is None:
        raise HTTPException(status_code=404, detail="MCP server not found.")
    if body.name is not None:
        srv.name = body.name.strip()
    if body.url is not None:
        srv.url = body.url.strip()
    if body.transport is not None:
        srv.transport = body.transport
    if body.auth_type is not None:
        srv.auth_type = body.auth_type
    if body.auth_token is not None and body.auth_token != "":
        srv.auth_token = body.auth_token.strip()
    if body.headers is not None:
        srv.headers = body.headers
    if body.require_approval is not None:
        srv.require_approval = body.require_approval
    if body.is_active is not None:
        srv.is_active = body.is_active
    srv.updated_at = epoch_now()
    await db.commit()
    return _serialize_mcp(srv)


@router.put("/mcp/{server_id}/access")
async def update_mcp_access(
    server_id: str,
    body: AccessGrantsPayload,
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    srv = (await db.execute(select(McpServer).where(McpServer.id == server_id))).scalar_one_or_none()
    if srv is None:
        raise HTTPException(status_code=404, detail="MCP server not found.")
    srv.access_grants = normalize_access_grants(body.access_grants)
    srv.updated_at = epoch_now()
    await db.commit()
    return _serialize_mcp(srv)


@router.delete("/mcp/{server_id}")
async def delete_mcp_server(
    server_id: str,
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    srv = (await db.execute(select(McpServer).where(McpServer.id == server_id))).scalar_one_or_none()
    if srv is None:
        raise HTTPException(status_code=404, detail="MCP server not found.")
    await db.delete(srv)
    await db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Python Tools & Functions
# ---------------------------------------------------------------------------


class ToolPayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    description: str = ""
    code: str = ""
    valves: dict = Field(default_factory=dict)
    meta: dict = Field(default_factory=dict)
    is_active: bool = True
    access_grants: list[dict] = Field(default_factory=list)
    commit_message: str = ""


class ToolExecutePayload(BaseModel):
    method: str
    arguments: dict[str, Any] = Field(default_factory=dict)
    file_ids: list[str] = Field(default_factory=list)


class ToolImportUrlPayload(BaseModel):
    url: str = Field(min_length=4)


class ToolValvesPayload(BaseModel):
    valves: dict[str, Any] = Field(default_factory=dict)


def _serialize_tool(
    t: ToolRecord,
    user: User,
    user_group_ids: set[str],
    owner_names: dict[str, str],
) -> dict:
    grants = normalize_access_grants(t.access_grants)
    return {
        "id": t.id,
        "user_id": t.user_id,
        "owner_name": owner_names.get(t.user_id or "", ""),
        "name": t.name,
        "description": t.description,
        "code": t.code,
        "specs": t.specs or [],
        "valves": t.valves or {},
        "meta": t.meta or {},
        "version": t.version,
        "is_active": t.is_active,
        "access_grants": grants,
        "write_access": has_access(user, t.user_id, grants, user_group_ids, "write"),
        "updated_at": t.updated_at,
    }


@router.get("/tools")
async def list_tools(
    page: int = 0,
    limit: int = 0,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    user_group_ids = await get_user_group_ids(db, user.id)
    rows = (await db.execute(select(ToolRecord).order_by(ToolRecord.updated_at.desc()))).scalars().all()
    visible = [t for t in rows if has_access(user, t.user_id, t.access_grants, user_group_ids, "read")]
    if limit > 0:
        start = max(0, (max(1, page) - 1) * limit)
        visible = visible[start : start + limit]
    owner_names = await get_owner_names(db, {t.user_id or "" for t in visible})
    return [_serialize_tool(t, user, user_group_ids, owner_names) for t in visible]


@router.post("/tools", status_code=status.HTTP_201_CREATED)
async def create_tool(
    body: ToolPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    await require_workspace_permission(db, user, "tools")
    grants = await validate_sharing_permissions(db, user, body.access_grants, "tools")
    specs = []
    if body.code.strip():
        try:
            specs = extract_tool_specs(body.code)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid Python tool code: {exc}") from exc
    now = epoch_now()
    rec = ToolRecord(
        user_id=user.id,
        name=body.name.strip(),
        description=body.description,
        code=body.code,
        specs=specs,
        valves=body.valves,
        meta=body.meta,
        is_active=body.is_active,
        access_grants=grants,
        created_at=now,
        updated_at=now,
    )
    db.add(rec)
    await db.flush()
    await _record_resource_version(
        db,
        "tool",
        rec.id,
        {"name": rec.name, "description": rec.description, "code": rec.code, "meta": rec.meta or {}},
        user.id,
        body.commit_message or "Initial version",
    )
    await db.commit()
    user_group_ids = await get_user_group_ids(db, user.id)
    return _serialize_tool(rec, user, user_group_ids, {user.id: user.name})


@router.post("/tools/import-url", status_code=status.HTTP_201_CREATED)
async def import_tool_from_url(
    body: ToolImportUrlPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    await require_workspace_permission(db, user, "tools")
    raw_url = body.url.strip()
    parsed = urlsplit(raw_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Only http:// and https:// URLs are supported.")
    try:
        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
            resp = await client.get(raw_url)
            resp.raise_for_status()
            text_body = resp.text
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to fetch tool from URL: {exc}") from exc

    name = (parsed.path.rsplit("/", 1)[-1] or "imported_tool").replace(".py", "").replace(".json", "")
    description = f"Imported from {parsed.hostname}"
    code = text_body
    try:
        data = json.loads(text_body)
        if isinstance(data, dict) and data.get("content"):
            name = data.get("name") or name
            description = (data.get("meta") or {}).get("description") or data.get("description") or description
            code = data.get("content") or data.get("code") or ""
    except Exception:
        pass

    specs = []
    if code.strip():
        try:
            specs = extract_tool_specs(code)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid Python tool code: {exc}") from exc
    now = epoch_now()
    rec = ToolRecord(
        user_id=user.id,
        name=name[:128],
        description=description,
        code=code,
        specs=specs,
        valves={},
        meta={"source_url": raw_url},
        is_active=True,
        access_grants=[],
        created_at=now,
        updated_at=now,
    )
    db.add(rec)
    await db.flush()
    await _record_resource_version(
        db,
        "tool",
        rec.id,
        {"name": rec.name, "description": rec.description, "code": rec.code, "meta": rec.meta or {}},
        user.id,
        f"Imported from {raw_url}",
    )
    await db.commit()
    user_group_ids = await get_user_group_ids(db, user.id)
    return _serialize_tool(rec, user, user_group_ids, {user.id: user.name})


@router.get("/tools/{tool_id}/valves/spec")
async def get_tool_valves_spec(
    tool_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ToolRecord).where(ToolRecord.id == tool_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Tool not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")
    return {"spec": extract_valves_spec(rec.code), "valves": rec.valves or {}}


@router.get("/tools/{tool_id}/valves")
async def get_tool_valves(
    tool_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ToolRecord).where(ToolRecord.id == tool_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Tool not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")
    return {"valves": rec.valves or {}}


@router.post("/tools/{tool_id}/valves")
async def update_tool_valves(
    tool_id: str,
    body: ToolValvesPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ToolRecord).where(ToolRecord.id == tool_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Tool not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to update valves.")
    rec.valves = body.valves
    rec.updated_at = epoch_now()
    await db.commit()
    return {"id": rec.id, "valves": rec.valves}


@router.post("/tools/{tool_id}/clone", status_code=status.HTTP_201_CREATED)
async def clone_tool(
    tool_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    await require_workspace_permission(db, user, "tools")
    src = (await db.execute(select(ToolRecord).where(ToolRecord.id == tool_id))).scalar_one_or_none()
    if src is None:
        raise HTTPException(status_code=404, detail="Tool not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, src.user_id, src.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")
    now = epoch_now()
    copy_rec = ToolRecord(
        user_id=user.id,
        name=f"{src.name} (Copy)",
        description=src.description,
        code=src.code,
        specs=src.specs or [],
        valves=dict(src.valves or {}),
        meta=dict(src.meta or {}),
        is_active=True,
        access_grants=[],
        created_at=now,
        updated_at=now,
    )
    db.add(copy_rec)
    await db.flush()
    await _record_resource_version(
        db,
        "tool",
        copy_rec.id,
        {"name": copy_rec.name, "description": copy_rec.description, "code": copy_rec.code, "meta": copy_rec.meta or {}},
        user.id,
        f"Cloned from {src.name}",
    )
    await db.commit()
    return _serialize_tool(copy_rec, user, user_group_ids, {user.id: user.name})


@router.get("/tools/{tool_id}/versions")
async def list_tool_versions(
    tool_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ToolRecord).where(ToolRecord.id == tool_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Tool not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")
    return await _list_resource_versions(db, "tool", tool_id)


@router.post("/tools/{tool_id}/versions/{version_id}/promote")
async def promote_tool_version(
    tool_id: str,
    version_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ToolRecord).where(ToolRecord.id == tool_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Tool not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to promote tool version.")
    ver = (
        await db.execute(
            select(ResourceVersion).where(
                ResourceVersion.id == version_id,
                ResourceVersion.resource_type == "tool",
                ResourceVersion.resource_id == tool_id,
            )
        )
    ).scalar_one_or_none()
    if ver is None:
        raise HTTPException(status_code=404, detail="Version not found.")
    snap = ver.snapshot or {}
    rec.name = snap.get("name", rec.name)
    rec.description = snap.get("description", rec.description)
    rec.code = snap.get("code", rec.code)
    rec.meta = snap.get("meta", rec.meta or {})
    rec.specs = extract_tool_specs(rec.code) if rec.code.strip() else []
    rec.version = (rec.version or 1) + 1
    rec.updated_at = epoch_now()
    await _record_resource_version(
        db,
        "tool",
        rec.id,
        {"name": rec.name, "description": rec.description, "code": rec.code, "meta": rec.meta or {}},
        user.id,
        f"Restored from v{ver.version_num}",
    )
    await db.commit()
    owner_names = await get_owner_names(db, {rec.user_id or ""})
    return _serialize_tool(rec, user, user_group_ids, owner_names)


@router.put("/tools/{tool_id}/access")
async def update_tool_access(
    tool_id: str,
    body: AccessGrantsPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ToolRecord).where(ToolRecord.id == tool_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Tool not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to update permissions.")
    rec.access_grants = await validate_sharing_permissions(db, user, body.access_grants, "tools")
    rec.updated_at = epoch_now()
    await db.commit()
    return {"id": rec.id, "access_grants": rec.access_grants}


@router.post("/tools/{tool_id}/execute")
async def run_tool(
    tool_id: str,
    body: ToolExecutePayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ToolRecord).where(ToolRecord.id == tool_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Tool not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")
    test_files: list[dict[str, Any]] = []
    if body.file_ids:
        f_rows = (
            await db.execute(select(FileRecord).where(FileRecord.id.in_(body.file_ids)))
        ).scalars().all()
        for fr in f_rows:
            if user.role != "admin" and fr.user_id != user.id:
                continue
            test_files.append(
                {
                    "id": fr.id,
                    "file_id": fr.id,
                    "name": fr.filename,
                    "filename": fr.filename,
                    "content_type": fr.content_type,
                    "size": fr.size_bytes,
                    "size_bytes": fr.size_bytes,
                    "url": f"/api/v1/files/{fr.id}/download",
                }
            )
    try:
        output = await execute_python_tool(
            rec.code,
            body.method,
            body.arguments,
            valves=rec.valves or {},
            user={
                "id": user.id,
                "email": user.email,
                "name": user.name,
                "role": user.role,
            },
            files=test_files,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"output": output}


class ToolPatchPayload(BaseModel):
    name: str | None = None
    description: str | None = None
    code: str | None = None
    meta: dict | None = None
    is_active: bool | None = None
    commit_message: str = ""


@router.patch("/tools/{tool_id}")
async def update_tool(
    tool_id: str,
    body: ToolPatchPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ToolRecord).where(ToolRecord.id == tool_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Tool not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to update this tool.")
    code_changed = False
    if body.name is not None:
        rec.name = body.name.strip()
    if body.description is not None:
        rec.description = body.description
    if body.meta is not None:
        rec.meta = body.meta
    if body.code is not None:
        specs = []
        if body.code.strip():
            try:
                specs = extract_tool_specs(body.code)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Invalid Python tool code: {exc}") from exc
        if body.code != rec.code:
            code_changed = True
        rec.code = body.code
        rec.specs = specs
        rec.version = (rec.version or 1) + 1
    if body.is_active is not None:
        rec.is_active = body.is_active
    rec.updated_at = epoch_now()
    if code_changed or body.commit_message.strip():
        await _record_resource_version(
            db,
            "tool",
            rec.id,
            {"name": rec.name, "description": rec.description, "code": rec.code, "meta": rec.meta or {}},
            user.id,
            body.commit_message,
        )
    await db.commit()
    owner_names = await get_owner_names(db, {rec.user_id or ""})
    return _serialize_tool(rec, user, user_group_ids, owner_names)


@router.delete("/tools/{tool_id}")
async def delete_tool(
    tool_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(ToolRecord).where(ToolRecord.id == tool_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Tool not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to delete this tool.")
    await db.delete(rec)
    await db.commit()
    return {"status": "ok"}


class FunctionPayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    func_type: str = "filter"
    description: str = ""
    code: str = ""
    valves: dict = Field(default_factory=dict)
    is_active: bool = True
    is_global: bool = False


@router.get("/functions")
async def list_functions(
    _user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(select(FunctionRecord).order_by(FunctionRecord.updated_at.desc()))
    ).scalars().all()
    return [
        {
            "id": f.id,
            "name": f.name,
            "func_type": f.func_type,
            "description": f.description,
            "code": f.code,
            "is_active": f.is_active,
            "is_global": f.is_global,
            "updated_at": f.updated_at,
        }
        for f in rows
    ]


@router.post("/functions", status_code=status.HTTP_201_CREATED)
async def create_function(
    body: FunctionPayload,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    rec = FunctionRecord(
        user_id=admin.id,
        name=body.name.strip(),
        func_type=body.func_type,
        description=body.description,
        code=body.code,
        valves=body.valves,
        is_active=body.is_active,
        is_global=body.is_global,
        created_at=now,
        updated_at=now,
    )
    db.add(rec)
    await db.commit()
    return {"id": rec.id, "name": rec.name, "func_type": rec.func_type}


@router.delete("/functions/{func_id}")
async def delete_function(
    func_id: str,
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (
        await db.execute(select(FunctionRecord).where(FunctionRecord.id == func_id))
    ).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Function not found.")
    await db.delete(rec)
    await db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Skills & Multi-file Bundles
# ---------------------------------------------------------------------------


class SkillPayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    command: str = Field(min_length=1, max_length=64)
    description: str = ""
    content: str = ""
    attachments: list[dict[str, Any]] = Field(default_factory=list)
    meta: dict = Field(default_factory=dict)
    is_active: bool = True
    access_grants: list[dict] = Field(default_factory=list)
    commit_message: str | None = ""


class SkillPatchPayload(BaseModel):
    name: str | None = None
    command: str | None = None
    description: str | None = None
    content: str | None = None
    attachments: list[dict[str, Any]] | None = None
    meta: dict | None = None
    is_active: bool | None = None
    commit_message: str | None = ""


class SkillImportUrlPayload(BaseModel):
    url: str = Field(min_length=4)


def _strip_nul(text: str | None) -> str:
    """Remove NUL bytes which PostgreSQL TEXT/JSONB columns reject."""
    if not text:
        return ""
    return text.replace("\x00", "")


def _sanitize_json_value(value: Any) -> Any:
    """Recursively strip NUL bytes from strings in JSON-serializable structures."""
    if isinstance(value, str):
        return value.replace("\x00", "")
    if isinstance(value, list):
        return [_sanitize_json_value(item) for item in value]
    if isinstance(value, dict):
        return {str(k).replace("\x00", ""): _sanitize_json_value(v) for k, v in value.items()}
    return value


def _is_ignored_bundle_path(rel_path: str) -> bool:
    parts = [p for p in rel_path.split("/") if p]
    if not parts or ".." in parts:
        return True
    if parts[0] == "__MACOSX" or parts[-1] == ".DS_Store":
        return True
    return False


def _decode_bundle_file(raw_bytes: bytes) -> tuple[str, str, int]:
    """Return (content, encoding, byte_size); binary files are stored losslessly as base64."""
    size = len(raw_bytes)
    if b"\x00" in raw_bytes:
        return base64.b64encode(raw_bytes).decode("ascii"), "base64", size
    try:
        text = raw_bytes.decode("utf-8")
        return text, "utf-8", size
    except UnicodeDecodeError:
        return base64.b64encode(raw_bytes).decode("ascii"), "base64", size


def _sanitize_skill_files(attachments: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    cleaned: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in attachments or []:
        if not isinstance(item, dict):
            continue
        path = _strip_nul(str(item.get("path") or "")).strip().lstrip("/")
        if not path or path == "SKILL.md" or _is_ignored_bundle_path(path) or path in seen:
            continue
        encoding = str(item.get("encoding") or "utf-8").strip().lower()
        raw_content = str(item.get("content") or "")
        seen.add(path)
        if encoding == "base64":
            b64_content = _strip_nul(raw_content).strip()
            try:
                decoded_size = len(base64.b64decode(b64_content, validate=False))
            except Exception:
                decoded_size = int(item.get("size") or len(b64_content))
            cleaned.append(
                {
                    "path": path,
                    "content": b64_content,
                    "encoding": "base64",
                    "size": decoded_size,
                }
            )
        else:
            content = _strip_nul(raw_content)
            cleaned.append(
                {
                    "path": path,
                    "content": content,
                    "size": len(content.encode("utf-8")),
                }
            )
    return cleaned


def _parse_frontmatter(md: str) -> dict[str, str]:
    match = re.match(r"^---\s*\n(.*?)\n---\s*\n", md or "", re.DOTALL)
    if not match:
        return {}
    out: dict[str, str] = {}
    for line in match.group(1).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            out[k.strip().lower()] = v.strip().strip('"').strip("'")
    return out


def _serialize_skill(
    s: SkillRecord,
    user: User,
    user_group_ids: set[str],
    owner_names: dict[str, str],
) -> dict:
    grants = normalize_access_grants(s.access_grants)
    return {
        "id": s.id,
        "user_id": s.user_id,
        "owner_name": owner_names.get(s.user_id or "", ""),
        "name": s.name,
        "command": s.command,
        "description": s.description,
        "content": s.content,
        "attachments": s.attachments or [],
        "meta": s.meta or {},
        "is_active": s.is_active,
        "access_grants": grants,
        "write_access": has_access(user, s.user_id, grants, user_group_ids, "write"),
        "updated_at": s.updated_at,
    }


@router.get("/skills")
async def list_skills(
    page: int = 0,
    limit: int = 0,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    user_group_ids = await get_user_group_ids(db, user.id)
    rows = (await db.execute(select(SkillRecord).order_by(SkillRecord.name.asc()))).scalars().all()
    visible = [s for s in rows if has_access(user, s.user_id, s.access_grants, user_group_ids, "read")]
    if limit > 0:
        start = max(0, (max(1, page) - 1) * limit)
        visible = visible[start : start + limit]
    owner_names = await get_owner_names(db, {s.user_id or "" for s in visible})
    return [_serialize_skill(s, user, user_group_ids, owner_names) for s in visible]


@router.post("/skills", status_code=status.HTTP_201_CREATED)
async def create_skill(
    body: SkillPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    await require_workspace_permission(db, user, "skills")
    grants = await validate_sharing_permissions(db, user, body.access_grants, "skills")
    name = _strip_nul(body.name).strip()[:128]
    cmd = _strip_nul(body.command).strip().lstrip("/")[:64]
    if not name or not cmd:
        raise HTTPException(status_code=400, detail="Skill name and command ID are required.")
    existing = (
        await db.execute(select(SkillRecord.id).where(SkillRecord.command == cmd))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail=f"Skill ID '/{cmd}' already exists. Please choose a different ID.",
        )
    now = epoch_now()
    attachments = _sanitize_skill_files(body.attachments)
    clean_meta = _sanitize_json_value(body.meta or {})
    if not isinstance(clean_meta, dict):
        clean_meta = {}
    rec = SkillRecord(
        user_id=user.id,
        name=name,
        command=cmd,
        description=_strip_nul(body.description),
        content=_strip_nul(body.content),
        attachments=attachments,
        meta=clean_meta,
        is_active=body.is_active,
        access_grants=grants,
        created_at=now,
        updated_at=now,
    )
    db.add(rec)
    try:
        await db.flush()
        await _record_resource_version(
            db,
            "skill",
            rec.id,
            {
                "name": rec.name,
                "command": rec.command,
                "description": rec.description,
                "content": rec.content,
                "attachments": rec.attachments,
                "meta": rec.meta or {},
            },
            user.id,
            _strip_nul(body.commit_message) or "Initial version",
        )
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail=f"Skill ID '/{cmd}' already exists. Please choose a different ID.",
        ) from exc
    user_group_ids = await get_user_group_ids(db, user.id)
    return _serialize_skill(rec, user, user_group_ids, {user.id: user.name})


@router.post("/skills/import-bundle", status_code=status.HTTP_201_CREATED)
async def import_skill_bundle(
    file: UploadFile = File(...),
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Import a .skill, .zip, .md, or .json skill package into workspace skills."""
    await require_workspace_permission(db, user, "skills")
    raw = await file.read()
    filename = (file.filename or "skill").lower()
    name = _strip_nul((file.filename or "Imported Skill").rsplit(".", 1)[0]).strip() or "Imported Skill"
    description = ""
    content = ""
    attachments: list[dict[str, Any]] = []

    if filename.endswith((".zip", ".skill")):
        try:
            with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
                for info in zf.infolist():
                    if info.is_dir():
                        continue
                    rel = _strip_nul(info.filename).lstrip("/")
                    if _is_ignored_bundle_path(rel):
                        continue
                    try:
                        file_bytes = zf.read(info)
                    except Exception:
                        continue
                    base = rel.rsplit("/", 1)[-1]
                    if base.upper() == "SKILL.MD" and not content:
                        content = _strip_nul(file_bytes.decode("utf-8", errors="replace"))
                    elif base == "manifest.json":
                        try:
                            m = json.loads(_strip_nul(file_bytes.decode("utf-8", errors="replace")))
                            if isinstance(m, dict):
                                if m.get("name"):
                                    name = _strip_nul(str(m["name"])).strip() or name
                                if m.get("description"):
                                    description = _strip_nul(str(m["description"]))
                        except Exception:
                            pass
                    else:
                        decoded_content, enc, byte_size = _decode_bundle_file(file_bytes)
                        entry: dict[str, Any] = {
                            "path": rel,
                            "content": decoded_content,
                            "size": byte_size,
                        }
                        if enc == "base64":
                            entry["encoding"] = "base64"
                        attachments.append(entry)
        except zipfile.BadZipFile as exc:
            raise HTTPException(status_code=400, detail="Invalid .zip/.skill archive.") from exc
    elif filename.endswith(".json"):
        try:
            data = json.loads(_strip_nul(raw.decode("utf-8", errors="replace")))
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid JSON skill file: {exc}") from exc
        item = data[0] if isinstance(data, list) and data else data
        if not isinstance(item, dict):
            raise HTTPException(status_code=400, detail="JSON skill file must contain an object.")
        name = _strip_nul(str(item.get("name") or name)).strip() or name
        description = _strip_nul(str(item.get("description") or ""))
        content = _strip_nul(str(item.get("content") or ""))
        attachments = _sanitize_skill_files(item.get("attachments") or [])
    else:
        content = _strip_nul(raw.decode("utf-8", errors="replace"))

    fm = _parse_frontmatter(content)
    if fm.get("name"):
        name = _strip_nul(fm["name"]).strip() or name
    if fm.get("description") and not description:
        description = _strip_nul(fm["description"])

    base_cmd = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.lower()).strip("-") or "skill"
    cmd = f"{base_cmd[:48]}-{uuid.uuid4().hex[:5]}"
    now = epoch_now()
    rec = SkillRecord(
        user_id=user.id,
        name=name[:128],
        command=cmd,
        description=description,
        content=content or f"# {name}\n",
        attachments=_sanitize_skill_files(attachments),
        meta={},
        is_active=True,
        access_grants=[],
        created_at=now,
        updated_at=now,
    )
    db.add(rec)
    await db.flush()
    await _record_resource_version(
        db,
        "skill",
        rec.id,
        {
            "name": rec.name,
            "command": rec.command,
            "description": rec.description,
            "content": rec.content,
            "attachments": rec.attachments,
            "meta": rec.meta or {},
        },
        user.id,
        f"Imported from {_strip_nul(file.filename) or 'bundle'}",
    )
    await db.commit()
    user_group_ids = await get_user_group_ids(db, user.id)
    return _serialize_skill(rec, user, user_group_ids, {user.id: user.name})


@router.post("/skills/import-url", status_code=status.HTTP_201_CREATED)
async def import_skill_from_url(
    body: SkillImportUrlPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    await require_workspace_permission(db, user, "skills")
    raw_url = body.url.strip()
    parsed = urlsplit(raw_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Only http:// and https:// URLs are supported.")
    try:
        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
            resp = await client.get(raw_url)
            resp.raise_for_status()
            text_val = _strip_nul(resp.text)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to fetch skill from URL: {exc}") from exc

    fm = _parse_frontmatter(text_val)
    name = _strip_nul(
        fm.get("name") or (parsed.path.rsplit("/", 1)[-1].replace(".md", "") or "Imported Skill")
    ).strip() or "Imported Skill"
    description = _strip_nul(fm.get("description") or f"Imported from {parsed.hostname}")
    base_cmd = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.lower()).strip("-") or "skill"
    cmd = f"{base_cmd[:48]}-{uuid.uuid4().hex[:5]}"
    now = epoch_now()
    rec = SkillRecord(
        user_id=user.id,
        name=name[:128],
        command=cmd,
        description=description,
        content=text_val,
        attachments=[],
        meta={"source_url": raw_url},
        is_active=True,
        access_grants=[],
        created_at=now,
        updated_at=now,
    )
    db.add(rec)
    await db.flush()
    await _record_resource_version(
        db,
        "skill",
        rec.id,
        {
            "name": rec.name,
            "command": rec.command,
            "description": rec.description,
            "content": rec.content,
            "attachments": [],
            "meta": rec.meta or {},
        },
        user.id,
        f"Imported from {raw_url}",
    )
    await db.commit()
    user_group_ids = await get_user_group_ids(db, user.id)
    return _serialize_skill(rec, user, user_group_ids, {user.id: user.name})


@router.get("/skills/{skill_id}/export")
async def export_skill_bundle(
    skill_id: str,
    format: str = "skill",
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(SkillRecord).where(SkillRecord.id == skill_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Skill not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")

    safe_cmd = re.sub(r"[^a-zA-Z0-9._-]+", "_", rec.command or rec.name) or "skill"
    if format == "json":
        payload = json.dumps(
            {
                "name": rec.name,
                "command": rec.command,
                "description": rec.description,
                "content": rec.content,
                "attachments": rec.attachments or [],
                "meta": rec.meta or {},
            },
            ensure_ascii=False,
            indent=2,
        )
        return StreamingResponse(
            io.BytesIO(payload.encode("utf-8")),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{safe_cmd}.json"'},
        )

    ext = "zip" if format == "zip" else "skill"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("SKILL.md", rec.content or "")
        zf.writestr(
            "manifest.json",
            json.dumps(
                {
                    "name": rec.name,
                    "command": rec.command,
                    "description": rec.description,
                    "meta": rec.meta or {},
                },
                ensure_ascii=False,
                indent=2,
            ),
        )
        for att in rec.attachments or []:
            if isinstance(att, dict) and att.get("path"):
                if str(att.get("encoding") or "").lower() == "base64":
                    try:
                        zf.writestr(str(att["path"]), base64.b64decode(str(att.get("content") or "")))
                        continue
                    except Exception:
                        pass
                zf.writestr(str(att["path"]), str(att.get("content") or ""))
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{safe_cmd}.{ext}"'},
    )


@router.post("/skills/{skill_id}/clone", status_code=status.HTTP_201_CREATED)
async def clone_skill(
    skill_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    await require_workspace_permission(db, user, "skills")
    src = (await db.execute(select(SkillRecord).where(SkillRecord.id == skill_id))).scalar_one_or_none()
    if src is None:
        raise HTTPException(status_code=404, detail="Skill not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, src.user_id, src.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")
    now = epoch_now()
    suffix = uuid.uuid4().hex[:5]
    copy_rec = SkillRecord(
        user_id=user.id,
        name=f"{src.name} (Copy)",
        command=f"{src.command[:48]}-{suffix}",
        description=src.description,
        content=src.content,
        attachments=list(src.attachments or []),
        meta=dict(src.meta or {}),
        is_active=True,
        access_grants=[],
        created_at=now,
        updated_at=now,
    )
    db.add(copy_rec)
    await db.flush()
    await _record_resource_version(
        db,
        "skill",
        copy_rec.id,
        {
            "name": copy_rec.name,
            "command": copy_rec.command,
            "description": copy_rec.description,
            "content": copy_rec.content,
            "attachments": copy_rec.attachments,
            "meta": copy_rec.meta or {},
        },
        user.id,
        f"Cloned from {src.name}",
    )
    await db.commit()
    return _serialize_skill(copy_rec, user, user_group_ids, {user.id: user.name})


@router.get("/skills/{skill_id}/versions")
async def list_skill_versions(
    skill_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(SkillRecord).where(SkillRecord.id == skill_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Skill not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")
    return await _list_resource_versions(db, "skill", skill_id)


@router.post("/skills/{skill_id}/versions/{version_id}/promote")
async def promote_skill_version(
    skill_id: str,
    version_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(SkillRecord).where(SkillRecord.id == skill_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Skill not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to promote skill version.")
    ver = (
        await db.execute(
            select(ResourceVersion).where(
                ResourceVersion.id == version_id,
                ResourceVersion.resource_type == "skill",
                ResourceVersion.resource_id == skill_id,
            )
        )
    ).scalar_one_or_none()
    if ver is None:
        raise HTTPException(status_code=404, detail="Version not found.")
    snap = ver.snapshot or {}
    rec.name = snap.get("name", rec.name)
    rec.description = snap.get("description", rec.description)
    rec.content = snap.get("content", rec.content)
    rec.attachments = snap.get("attachments", rec.attachments or [])
    rec.meta = snap.get("meta", rec.meta or {})
    rec.updated_at = epoch_now()
    await _record_resource_version(
        db,
        "skill",
        rec.id,
        {
            "name": rec.name,
            "command": rec.command,
            "description": rec.description,
            "content": rec.content,
            "attachments": rec.attachments,
            "meta": rec.meta or {},
        },
        user.id,
        f"Restored from v{ver.version_num}",
    )
    await db.commit()
    owner_names = await get_owner_names(db, {rec.user_id or ""})
    return _serialize_skill(rec, user, user_group_ids, owner_names)


@router.put("/skills/{skill_id}/access")
async def update_skill_access(
    skill_id: str,
    body: AccessGrantsPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(SkillRecord).where(SkillRecord.id == skill_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Skill not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to update permissions.")
    rec.access_grants = await validate_sharing_permissions(db, user, body.access_grants, "skills")
    rec.updated_at = epoch_now()
    await db.commit()
    return {"id": rec.id, "access_grants": rec.access_grants}


@router.patch("/skills/{skill_id}")
async def update_skill(
    skill_id: str,
    body: SkillPatchPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(SkillRecord).where(SkillRecord.id == skill_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Skill not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to update this skill.")
    content_changed = False
    if body.name is not None:
        clean_name = _strip_nul(body.name).strip()[:128]
        if not clean_name:
            raise HTTPException(status_code=400, detail="Skill name cannot be empty.")
        rec.name = clean_name
    if body.command is not None:
        clean_cmd = _strip_nul(body.command).strip().lstrip("/")[:64]
        if not clean_cmd:
            raise HTTPException(status_code=400, detail="Skill command ID cannot be empty.")
        if clean_cmd != rec.command:
            dup = (
                await db.execute(
                    select(SkillRecord.id).where(
                        SkillRecord.command == clean_cmd,
                        SkillRecord.id != skill_id,
                    )
                )
            ).scalar_one_or_none()
            if dup is not None:
                raise HTTPException(
                    status_code=409,
                    detail=f"Skill ID '/{clean_cmd}' already exists. Please choose a different ID.",
                )
        rec.command = clean_cmd
    if body.description is not None:
        rec.description = _strip_nul(body.description)
    if body.content is not None:
        clean_content = _strip_nul(body.content)
        if clean_content != rec.content:
            content_changed = True
        rec.content = clean_content
    if body.attachments is not None:
        content_changed = True
        rec.attachments = _sanitize_skill_files(body.attachments)
    if body.meta is not None:
        clean_meta = _sanitize_json_value(body.meta)
        rec.meta = clean_meta if isinstance(clean_meta, dict) else {}
    if body.is_active is not None:
        rec.is_active = body.is_active
    rec.updated_at = epoch_now()
    commit_msg = _strip_nul(body.commit_message).strip()
    if content_changed or commit_msg:
        await _record_resource_version(
            db,
            "skill",
            rec.id,
            {
                "name": rec.name,
                "command": rec.command,
                "description": rec.description,
                "content": rec.content,
                "attachments": rec.attachments or [],
                "meta": rec.meta or {},
            },
            user.id,
            commit_msg,
        )
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail=f"Skill ID '/{rec.command}' already exists. Please choose a different ID.",
        ) from exc
    owner_names = await get_owner_names(db, {rec.user_id or ""})
    return _serialize_skill(rec, user, user_group_ids, owner_names)


@router.delete("/skills/{skill_id}")
async def delete_skill(
    skill_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(SkillRecord).where(SkillRecord.id == skill_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Skill not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to delete this skill.")
    await db.delete(rec)
    await db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Prompts (with is_active, tags, localization, clone & version history)
# ---------------------------------------------------------------------------


class PromptPayload(BaseModel):
    command: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=255)
    content: str = Field(min_length=1)
    tags: list[str] = Field(default_factory=list)
    meta: dict = Field(default_factory=dict)
    is_active: bool = True
    access_grants: list[dict] = Field(default_factory=list)
    commit_message: str = ""


class PromptPatchPayload(BaseModel):
    command: str | None = None
    title: str | None = None
    content: str | None = None
    tags: list[str] | None = None
    meta: dict | None = None
    is_active: bool | None = None
    commit_message: str = ""


def _clean_tags(tags: list[str] | None) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for t in tags or []:
        s = str(t).strip()
        if s and s.lower() not in seen:
            seen.add(s.lower())
            out.append(s)
    return out


def _serialize_prompt(
    p: PromptRecord,
    user: User,
    user_group_ids: set[str],
    owner_names: dict[str, str],
) -> dict:
    grants = normalize_access_grants(p.access_grants)
    return {
        "id": p.id,
        "user_id": p.user_id,
        "owner_name": owner_names.get(p.user_id or "", ""),
        "command": p.command,
        "title": p.title,
        "content": p.content,
        "tags": p.tags or [],
        "meta": p.meta or {},
        "is_active": bool(p.is_active),
        "access_grants": grants,
        "write_access": has_access(user, p.user_id, grants, user_group_ids, "write"),
        "updated_at": p.updated_at,
    }


@router.get("/prompts")
async def list_prompts(
    page: int = 0,
    limit: int = 0,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    user_group_ids = await get_user_group_ids(db, user.id)
    rows = (await db.execute(select(PromptRecord).order_by(PromptRecord.command.asc()))).scalars().all()
    visible = [p for p in rows if has_access(user, p.user_id, p.access_grants, user_group_ids, "read")]
    if limit > 0:
        start = max(0, (max(1, page) - 1) * limit)
        visible = visible[start : start + limit]
    owner_names = await get_owner_names(db, {p.user_id or "" for p in visible})
    return [_serialize_prompt(p, user, user_group_ids, owner_names) for p in visible]


@router.post("/prompts", status_code=status.HTTP_201_CREATED)
async def create_prompt(
    body: PromptPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    await require_workspace_permission(db, user, "prompts")
    grants = await validate_sharing_permissions(db, user, body.access_grants, "prompts")
    cmd = body.command.strip().lstrip("/")
    now = epoch_now()
    rec = PromptRecord(
        user_id=user.id,
        command=cmd,
        title=body.title.strip(),
        content=body.content,
        tags=_clean_tags(body.tags),
        meta=body.meta,
        is_active=body.is_active,
        access_grants=grants,
        created_at=now,
        updated_at=now,
    )
    db.add(rec)
    await db.flush()
    await _record_resource_version(
        db,
        "prompt",
        rec.id,
        {"command": rec.command, "title": rec.title, "content": rec.content, "tags": rec.tags or []},
        user.id,
        body.commit_message or "Initial version",
    )
    await db.commit()
    user_group_ids = await get_user_group_ids(db, user.id)
    return _serialize_prompt(rec, user, user_group_ids, {user.id: user.name})


@router.post("/prompts/{prompt_id}/clone", status_code=status.HTTP_201_CREATED)
async def clone_prompt(
    prompt_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    await require_workspace_permission(db, user, "prompts")
    src = (await db.execute(select(PromptRecord).where(PromptRecord.id == prompt_id))).scalar_one_or_none()
    if src is None:
        raise HTTPException(status_code=404, detail="Prompt not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, src.user_id, src.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")
    now = epoch_now()
    suffix = uuid.uuid4().hex[:5]
    copy_rec = PromptRecord(
        user_id=user.id,
        command=f"{src.command[:48]}-{suffix}",
        title=f"{src.title} (Copy)",
        content=src.content,
        tags=list(src.tags or []),
        meta=dict(src.meta or {}),
        is_active=True,
        access_grants=[],
        created_at=now,
        updated_at=now,
    )
    db.add(copy_rec)
    await db.flush()
    await _record_resource_version(
        db,
        "prompt",
        copy_rec.id,
        {"command": copy_rec.command, "title": copy_rec.title, "content": copy_rec.content, "tags": copy_rec.tags or []},
        user.id,
        f"Cloned from /{src.command}",
    )
    await db.commit()
    return _serialize_prompt(copy_rec, user, user_group_ids, {user.id: user.name})


@router.get("/prompts/{prompt_id}/versions")
async def list_prompt_versions(
    prompt_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(PromptRecord).where(PromptRecord.id == prompt_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Prompt not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "read"):
        raise HTTPException(status_code=403, detail="Access denied.")
    return await _list_resource_versions(db, "prompt", prompt_id)


@router.post("/prompts/{prompt_id}/versions/{version_id}/promote")
async def promote_prompt_version(
    prompt_id: str,
    version_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(PromptRecord).where(PromptRecord.id == prompt_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Prompt not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to promote prompt version.")
    ver = (
        await db.execute(
            select(ResourceVersion).where(
                ResourceVersion.id == version_id,
                ResourceVersion.resource_type == "prompt",
                ResourceVersion.resource_id == prompt_id,
            )
        )
    ).scalar_one_or_none()
    if ver is None:
        raise HTTPException(status_code=404, detail="Version not found.")
    snap = ver.snapshot or {}
    rec.title = snap.get("title", rec.title)
    rec.content = snap.get("content", rec.content)
    rec.tags = snap.get("tags", rec.tags or [])
    rec.updated_at = epoch_now()
    await _record_resource_version(
        db,
        "prompt",
        rec.id,
        {"command": rec.command, "title": rec.title, "content": rec.content, "tags": rec.tags or []},
        user.id,
        f"Restored from v{ver.version_num}",
    )
    await db.commit()
    owner_names = await get_owner_names(db, {rec.user_id or ""})
    return _serialize_prompt(rec, user, user_group_ids, owner_names)


@router.put("/prompts/{prompt_id}/access")
async def update_prompt_access(
    prompt_id: str,
    body: AccessGrantsPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(PromptRecord).where(PromptRecord.id == prompt_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Prompt not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to update permissions.")
    rec.access_grants = await validate_sharing_permissions(db, user, body.access_grants, "prompts")
    rec.updated_at = epoch_now()
    await db.commit()
    return {"id": rec.id, "access_grants": rec.access_grants}


@router.patch("/prompts/{prompt_id}")
async def update_prompt(
    prompt_id: str,
    body: PromptPatchPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(PromptRecord).where(PromptRecord.id == prompt_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Prompt not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to update this prompt.")
    content_changed = False
    if body.command is not None:
        rec.command = body.command.strip().lstrip("/")
    if body.title is not None:
        rec.title = body.title.strip()
    if body.content is not None:
        if body.content != rec.content:
            content_changed = True
        rec.content = body.content
    if body.tags is not None:
        rec.tags = _clean_tags(body.tags)
    if body.meta is not None:
        rec.meta = body.meta
    if body.is_active is not None:
        rec.is_active = body.is_active
    rec.updated_at = epoch_now()
    if content_changed or body.commit_message.strip():
        await _record_resource_version(
            db,
            "prompt",
            rec.id,
            {"command": rec.command, "title": rec.title, "content": rec.content, "tags": rec.tags or []},
            user.id,
            body.commit_message,
        )
    await db.commit()
    owner_names = await get_owner_names(db, {rec.user_id or ""})
    return _serialize_prompt(rec, user, user_group_ids, owner_names)


@router.delete("/prompts/{prompt_id}")
async def delete_prompt(
    prompt_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (await db.execute(select(PromptRecord).where(PromptRecord.id == prompt_id))).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Prompt not found.")
    user_group_ids = await get_user_group_ids(db, user.id)
    if not has_access(user, rec.user_id, rec.access_grants, user_group_ids, "write"):
        raise HTTPException(status_code=403, detail="Not authorized to delete this prompt.")
    await db.delete(rec)
    await db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# User Long-Term Memories & Subagents
# ---------------------------------------------------------------------------


class MemoryPayload(BaseModel):
    content: str = Field(min_length=1, max_length=2000)
    category: str = "general"


@router.get("/memories")
async def list_memories(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(MemoryRecord)
            .where(MemoryRecord.user_id == user.id)
            .order_by(MemoryRecord.updated_at.desc())
        )
    ).scalars().all()
    return [
        {
            "id": m.id,
            "content": m.content,
            "category": m.category,
            "created_at": m.created_at,
            "updated_at": m.updated_at,
        }
        for m in rows
    ]


@router.post("/memories", status_code=status.HTTP_201_CREATED)
async def create_memory(
    body: MemoryPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    rec = MemoryRecord(
        user_id=user.id,
        content=body.content.strip(),
        category=body.category,
        created_at=now,
        updated_at=now,
    )
    db.add(rec)
    await db.commit()
    return {"id": rec.id, "content": rec.content, "category": rec.category}


@router.patch("/memories/{memory_id}")
async def update_memory(
    memory_id: str,
    body: MemoryPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (
        await db.execute(
            select(MemoryRecord).where(MemoryRecord.id == memory_id, MemoryRecord.user_id == user.id)
        )
    ).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Memory not found.")
    rec.content = body.content.strip()
    rec.category = body.category
    rec.updated_at = epoch_now()
    await db.commit()
    return {
        "id": rec.id,
        "content": rec.content,
        "category": rec.category,
        "created_at": rec.created_at,
        "updated_at": rec.updated_at,
    }


@router.delete("/memories")
async def clear_all_memories(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(select(MemoryRecord).where(MemoryRecord.user_id == user.id))
    ).scalars().all()
    count = len(rows)
    for row in rows:
        await db.delete(row)
    await db.commit()
    return {"status": "ok", "deleted": count}


@router.delete("/memories/{memory_id}")
async def delete_memory(
    memory_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rec = (
        await db.execute(
            select(MemoryRecord).where(MemoryRecord.id == memory_id, MemoryRecord.user_id == user.id)
        )
    ).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Memory not found.")
    await db.delete(rec)
    await db.commit()
    return {"status": "ok"}


class SubagentRunPayload(BaseModel):
    model_id: str = "default"
    role: str = "Enterprise Analyst"
    task: str = Field(min_length=1)
    context: str = ""


@router.post("/subagents/run")
async def execute_subagent(
    body: SubagentRunPayload,
    _user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    return await run_subagent_task(
        db,
        model_id=body.model_id,
        role=body.role,
        task_prompt=body.task,
        context=body.context,
    )
