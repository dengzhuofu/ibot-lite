"""Lightweight asynchronous Langfuse trace ingestion service."""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.auth import SystemConfig

log = logging.getLogger(__name__)


async def _load_langfuse_config(db: AsyncSession) -> dict[str, Any]:
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "langfuse_settings"))
    ).scalar_one_or_none()
    return dict(row.value) if row and isinstance(row.value, dict) else {}


async def record_generation_trace(
    db: AsyncSession,
    *,
    user_id: str,
    chat_id: str,
    model_id: str,
    prompt: str,
    completion: str,
    usage: dict[str, Any] | None = None,
) -> None:
    """Send trace + generation event to Langfuse /api/public/ingestion when enabled."""
    cfg = await _load_langfuse_config(db)
    if not cfg.get("enabled"):
        return

    host = str(cfg.get("host") or "").rstrip("/")
    public_key = str(cfg.get("public_key") or "").strip()
    secret_key = str(cfg.get("secret_key") or "").strip()
    if not host or not public_key or not secret_key:
        return

    now_iso = datetime.now(timezone.utc).isoformat()
    trace_id = str(uuid.uuid4())
    gen_id = str(uuid.uuid4())
    u = usage or {}

    batch = [
        {
            "id": str(uuid.uuid4()),
            "type": "trace-create",
            "timestamp": now_iso,
            "body": {
                "id": trace_id,
                "name": "ibot-chat-completion",
                "userId": user_id,
                "sessionId": chat_id,
                "input": prompt[:4000],
                "output": completion[:4000],
            },
        },
        {
            "id": str(uuid.uuid4()),
            "type": "generation-create",
            "timestamp": now_iso,
            "body": {
                "id": gen_id,
                "traceId": trace_id,
                "name": "chat-generation",
                "model": model_id,
                "input": prompt[:4000],
                "output": completion[:4000],
                "usage": {
                    "input": int(u.get("prompt_tokens") or 0),
                    "output": int(u.get("completion_tokens") or 0),
                    "total": int(u.get("total_tokens") or 0),
                },
            },
        },
    ]

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                f"{host}/api/public/ingestion",
                auth=(public_key, secret_key),
                json={"batch": batch},
            )
            if resp.status_code >= 400:
                log.warning("Langfuse ingestion HTTP %s: %s", resp.status_code, resp.text[:200])
    except Exception as exc:
        log.warning("Langfuse trace sync failed: %s", exc)
