"""OpenAI-compatible upstream model connection management routes."""

from __future__ import annotations

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_operation_log
from app.core.database import get_db
from app.core.security import get_admin_user
from app.models.auth import User
from app.models.base import epoch_now
from app.models.chat import ModelConnection

router = APIRouter()


class ConnectionPayload(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    base_url: str = Field(min_length=4)
    api_key: str = ""
    provider_type: str = "openai"  # openai | ollama
    extra_headers: dict = Field(default_factory=dict)
    config: dict = Field(default_factory=dict)
    is_active: bool = True


class VerifyConnectionPayload(BaseModel):
    base_url: str = Field(min_length=4)
    api_key: str = ""
    provider_type: str = "openai"
    extra_headers: dict = Field(default_factory=dict)


def _serialize_conn(c: ModelConnection) -> dict:
    masked = ""
    if c.api_key:
        masked = c.api_key[:4] + "..." + c.api_key[-4:] if len(c.api_key) > 10 else "****"
    return {
        "id": c.id,
        "name": c.name,
        "base_url": c.base_url,
        "api_key_masked": masked,
        "has_api_key": bool(c.api_key),
        "provider_type": c.provider_type,
        "extra_headers": c.extra_headers or {},
        "config": c.config or {},
        "cached_models": c.cached_models or [],
        "is_active": c.is_active,
        "created_at": c.created_at,
        "updated_at": c.updated_at,
    }


async def _query_upstream_models(
    base_url: str,
    api_key: str,
    provider_type: str = "openai",
    extra_headers: dict | None = None,
    name: str = "",
    config: dict | None = None,
) -> list[dict]:
    base = base_url.strip().rstrip("/")
    headers = dict(extra_headers or {})
    if api_key:
        headers.setdefault("Authorization", f"Bearer {api_key}")
    is_ollama = provider_type == "ollama"
    url = f"{base}/api/tags" if is_ollama and not base.endswith("/v1") else f"{base}/models"
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.get(url, headers=headers)
        resp.raise_for_status()
        data = resp.json()

    raw_items = (
        data.get("models")
        if is_ollama and isinstance(data, dict) and isinstance(data.get("models"), list)
        else (data.get("data") if isinstance(data, dict) else data)
    )
    cfg = config or {}
    prefix = str(cfg.get("prefix_id") or "").strip()
    allow_raw = cfg.get("model_ids") or []
    allow_set = {str(x).strip() for x in allow_raw if str(x).strip()}

    models: list[dict] = []
    if isinstance(raw_items, list):
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            raw_id = str(item.get("id") or item.get("name") or "").strip()
            if not raw_id:
                continue
            if allow_set and raw_id not in allow_set:
                continue
            final_id = f"{prefix}.{raw_id}" if prefix else raw_id
            # Extract context window length when exposed by vLLM / llama.cpp / LiteLLM / OpenRouter
            ctx_len: int | None = None
            for k in (
                "max_model_len",
                "context_length",
                "context_window",
                "max_context_length",
                "input_token_limit",
                "n_ctx",
            ):
                val = item.get(k)
                if isinstance(val, (int, float)) and val > 0:
                    ctx_len = int(val)
                    break
            if ctx_len is None and isinstance(item.get("meta"), dict):
                n_ctx_train = item["meta"].get("n_ctx_train") or item["meta"].get("n_ctx")
                if isinstance(n_ctx_train, (int, float)) and n_ctx_train > 0:
                    ctx_len = int(n_ctx_train)
            entry: dict = {
                "id": final_id,
                "name": str(item.get("name") or final_id),
                "owned_by": str(item.get("owned_by") or name or provider_type),
            }
            if ctx_len is not None:
                entry["context_length"] = ctx_len
            models.append(entry)
    return models


async def discover_connection_models(conn: ModelConnection) -> list[dict]:
    return await _query_upstream_models(
        conn.base_url,
        conn.api_key,
        conn.provider_type,
        conn.extra_headers,
        conn.name,
        conn.config,
    )


@router.post("/verify")
async def verify_connection(
    body: VerifyConnectionPayload,
    _admin: User = Depends(get_admin_user),
):
    """Test upstream OpenAI/Ollama connectivity before saving."""
    try:
        models = await _query_upstream_models(
            body.base_url,
            body.api_key.strip(),
            body.provider_type,
            body.extra_headers,
        )
        return {"ok": True, "count": len(models), "models": models[:50]}
    except Exception as exc:
        return {"ok": False, "count": 0, "error": str(exc)}


@router.get("/")
async def list_connections(
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(select(ModelConnection).order_by(ModelConnection.created_at.desc()))
    ).scalars().all()
    return [_serialize_conn(c) for c in rows]


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_connection(
    body: ConnectionPayload,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    conn = ModelConnection(
        name=body.name.strip(),
        base_url=body.base_url.strip().rstrip("/"),
        api_key=body.api_key.strip(),
        provider_type=body.provider_type,
        extra_headers=body.extra_headers,
        config=body.config,
        is_active=body.is_active,
        created_at=now,
        updated_at=now,
    )
    try:
        conn.cached_models = await discover_connection_models(conn)
    except Exception:
        conn.cached_models = []

    db.add(conn)
    await db.flush()
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="connections",
        action="connections.create",
        summary=f"Added model connection {conn.name}",
        target_type="model_connection",
        target_id=conn.id,
    )
    await db.commit()
    return _serialize_conn(conn)


@router.patch("/{conn_id}")
async def update_connection(
    conn_id: str,
    body: ConnectionPayload,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    conn = (
        await db.execute(select(ModelConnection).where(ModelConnection.id == conn_id))
    ).scalar_one_or_none()
    if conn is None:
        raise HTTPException(status_code=404, detail="Connection not found.")
    conn.name = body.name.strip()
    conn.base_url = body.base_url.strip().rstrip("/")
    if body.api_key.strip():
        conn.api_key = body.api_key.strip()
    conn.provider_type = body.provider_type
    conn.extra_headers = body.extra_headers
    conn.config = body.config
    conn.is_active = body.is_active
    conn.updated_at = epoch_now()
    await db.commit()
    return _serialize_conn(conn)


@router.post("/{conn_id}/sync")
async def sync_connection_models(
    conn_id: str,
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    conn = (
        await db.execute(select(ModelConnection).where(ModelConnection.id == conn_id))
    ).scalar_one_or_none()
    if conn is None:
        raise HTTPException(status_code=404, detail="Connection not found.")
    try:
        models = await discover_connection_models(conn)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to query upstream models: {exc}") from exc
    conn.cached_models = models
    conn.updated_at = epoch_now()
    await db.commit()
    return {"status": "ok", "count": len(models), "models": models}


@router.delete("/{conn_id}")
async def delete_connection(
    conn_id: str,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    conn = (
        await db.execute(select(ModelConnection).where(ModelConnection.id == conn_id))
    ).scalar_one_or_none()
    if conn is None:
        raise HTTPException(status_code=404, detail="Connection not found.")
    await db.delete(conn)
    await db.commit()
    return {"status": "ok"}
