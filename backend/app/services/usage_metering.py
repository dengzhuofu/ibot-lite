"""Lightweight model/Agent invocation metering service (privacy-safe for temporary chats)."""

from __future__ import annotations

import hashlib
import logging
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal
from app.models.base import epoch_now
from app.models.chat import ModelUsageLog

log = logging.getLogger(__name__)


def hash_temporary_chat_id(raw_chat_id: str | None) -> str | None:
    """One-way hash for temporary chat correlation without storing client chat IDs."""
    if not raw_chat_id:
        return None
    digest = hashlib.sha256(str(raw_chat_id).encode("utf-8")).hexdigest()[:16]
    return f"tmp:{digest}"


def parse_usage_tokens(usage: dict[str, Any] | None) -> tuple[int, int, int, bool]:
    """Normalize OpenAI / LiteLLM / Anthropic token usage payload into (in, out, total, has_usage)."""
    if not isinstance(usage, dict) or not usage:
        return 0, 0, 0, False

    input_tokens = int(
        usage.get("prompt_tokens")
        or usage.get("input_tokens")
        or 0
    )
    output_tokens = int(
        usage.get("completion_tokens")
        or usage.get("output_tokens")
        or 0
    )
    total_tokens = int(usage.get("total_tokens") or 0)
    if total_tokens <= 0 and (input_tokens > 0 or output_tokens > 0):
        total_tokens = input_tokens + output_tokens

    has_usage = bool(
        input_tokens > 0
        or output_tokens > 0
        or total_tokens > 0
        or any(
            k in usage
            for k in ("prompt_tokens", "completion_tokens", "input_tokens", "output_tokens", "total_tokens")
        )
    )
    return max(0, input_tokens), max(0, output_tokens), max(0, total_tokens), has_usage


async def record_model_usage_log(
    *,
    user_id: str | None,
    model_id: str | None,
    base_model_id: str | None = None,
    chat_id: str | None = None,
    message_id: str | None = None,
    source: str = "chat",
    usage: dict[str, Any] | None = None,
    created_at: int | None = None,
    db: AsyncSession | None = None,
) -> None:
    """Persist a single invocation log entry without storing any message content."""
    clean_model_id = (model_id or "").strip()
    if not clean_model_id:
        return

    norm_source = source if source in ("chat", "temporary", "channel", "api") else "chat"
    stored_chat_id = (
        hash_temporary_chat_id(chat_id) if norm_source == "temporary" else (chat_id or None)
    )
    stored_msg_id = None if norm_source == "temporary" else (message_id or None)
    in_tok, out_tok, tot_tok, has_usage = parse_usage_tokens(usage)

    entry = ModelUsageLog(
        user_id=user_id,
        model_id=clean_model_id,
        base_model_id=(base_model_id or None),
        chat_id=stored_chat_id,
        message_id=stored_msg_id,
        source=norm_source,
        input_tokens=in_tok,
        output_tokens=out_tok,
        total_tokens=tot_tok,
        has_usage=has_usage,
        created_at=created_at if created_at is not None else epoch_now(),
    )

    try:
        if db is not None:
            db.add(entry)
            await db.commit()
        else:
            async with AsyncSessionLocal() as session:
                session.add(entry)
                await session.commit()
    except Exception as exc:
        log.warning("Failed to record model usage log for model=%s: %s", clean_model_id, exc)
