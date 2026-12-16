"""Unified OpenAI-compatible streaming chat engine with context compaction, RAG, web search, memory, and MCP/tool orchestration."""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncGenerator
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.auth import SystemConfig, User
from app.models.chat import ModelConnection, ModelRecord
from app.models.extensions import MemoryRecord, SkillRecord

log = logging.getLogger(__name__)


def compact_conversation_messages(
    messages: list[dict[str, Any]],
    max_chars: int = 36000,
    keep_recent: int = 10,
) -> tuple[list[dict[str, Any]], bool]:
    """Compact older turns into a structured rolling summary when conversation exceeds threshold."""
    total_chars = sum(len(str(m.get("content", ""))) for m in messages)
    if total_chars <= max_chars or len(messages) <= keep_recent + 1:
        return messages, False

    system_msgs = [m for m in messages if m.get("role") == "system"]
    non_system = [m for m in messages if m.get("role") != "system"]
    older = non_system[:-keep_recent]
    recent = non_system[-keep_recent:]

    summary_lines = []
    for m in older:
        role = m.get("role", "user")
        snippet = str(m.get("content", "")).replace("\n", " ").strip()[:240]
        if snippet:
            summary_lines.append(f"- [{role}] {snippet}")

    compacted_sys = {
        "role": "system",
        "content": (
            "Earlier conversation turns were compacted to preserve context budget:\n"
            + "\n".join(summary_lines[-20:])
        ),
    }
    return system_msgs + [compacted_sys] + recent, True


async def resolve_upstream_target(
    db: AsyncSession,
    model_id: str,
) -> tuple[ModelRecord | None, ModelConnection | None, str]:
    """Resolve custom model record, upstream connection, and actual upstream model id."""
    custom = (await db.execute(select(ModelRecord).where(ModelRecord.id == model_id))).scalar_one_or_none()
    upstream_id = (custom.base_model_id if custom and custom.base_model_id else model_id)

    conn: ModelConnection | None = None
    if custom and custom.connection_id:
        conn = (
            await db.execute(select(ModelConnection).where(ModelConnection.id == custom.connection_id))
        ).scalar_one_or_none()

    if conn is None:
        conns = (
            await db.execute(select(ModelConnection).where(ModelConnection.is_active.is_(True)))
        ).scalars().all()
        for c in conns:
            ids = {str(item.get("id")) for item in (c.cached_models or []) if isinstance(item, dict)}
            if upstream_id in ids:
                conn = c
                break
        if conn is None and conns:
            conn = conns[0]

    return custom, conn, upstream_id


async def build_enriched_system_prompt(
    db: AsyncSession,
    user: User,
    custom_model: ModelRecord | None,
    skill_ids: list[str] | None = None,
    rag_context: str = "",
    web_context: str = "",
    user_query: str = "",
    include_memories: bool = True,
) -> str:
    parts: list[str] = []
    if custom_model and custom_model.system_prompt:
        parts.append(custom_model.system_prompt.strip())

    # Inject personal default system prompt if configured
    user_sys = (user.settings or {}).get("system")
    if isinstance(user_sys, str) and user_sys.strip():
        parts.append(user_sys.strip())

    # Inject attached skills
    merged_skill_ids = list(dict.fromkeys((custom_model.skill_ids if custom_model else []) + (skill_ids or [])))
    if merged_skill_ids:
        rows = (
            await db.execute(
                select(SkillRecord).where(
                    SkillRecord.id.in_(merged_skill_ids),
                    SkillRecord.is_active.is_(True),
                )
            )
        ).scalars().all()
        for sk in rows:
            parts.append(f"## Skill: {sk.name}\n{sk.content}")

    # Inject user's long-term memories (respecting user & global toggles)
    user_ui = (user.settings or {}).get("ui") if isinstance((user.settings or {}).get("ui"), dict) else {}
    if include_memories and user_ui.get("memoriesEnabled", True) is not False:
        mem_rows = (
            await db.execute(
                select(MemoryRecord)
                .where(MemoryRecord.user_id == user.id)
                .order_by(MemoryRecord.updated_at.desc())
                .limit(12)
            )
        ).scalars().all()
        if mem_rows:
            mem_text = "\n".join(f"- {m.content}" for m in mem_rows)
            parts.append(f"## User Memories\n{mem_text}")

    if rag_context:
        rag_row = (
            await db.execute(select(SystemConfig).where(SystemConfig.key == "rag_settings"))
        ).scalar_one_or_none()
        rag_cfg = rag_row.value if rag_row and isinstance(rag_row.value, dict) else {}
        custom_tpl = str(rag_cfg.get("rag_template") or "").strip()
        if custom_tpl:
            rendered = custom_tpl.replace("{{CONTEXT}}", rag_context).replace("{{QUERY}}", user_query)
            parts.append(rendered)
        else:
            parts.append(
                "## Knowledge Base Context\n"
                "Use the following verified enterprise knowledge snippets when relevant and cite their source filename:\n"
                + rag_context
            )

    if web_context:
        parts.append(
            "## Web Search Results\n"
            "Use the following live search results and cite source URLs:\n"
            + web_context
        )

    return "\n\n".join(p for p in parts if p)


async def stream_openai_completion(
    conn: ModelConnection | None,
    upstream_model: str,
    messages: list[dict[str, Any]],
    params: dict[str, Any] | None = None,
    tools: list[dict[str, Any]] | None = None,
) -> AsyncGenerator[dict[str, Any], None]:
    """Stream normalized events: delta, reasoning, tool_call, usage, done, error."""
    if conn is None:
        # Helpful deterministic fallback when no upstream LLM connection has been configured yet
        last_user = next((m.get("content", "") for m in reversed(messages) if m.get("role") == "user"), "")
        fallback_text = (
            "当前尚未配置上游 OpenAI 兼容模型连接。\n\n"
            "请前往 **管理后台 → 模型连接 (Connections)** 添加公司模型网关地址（如 Azure OpenAI / vLLM / LiteLLM / 本地 llama-server `http://127.0.0.1:8080/v1`）后即可获得实时大模型流式回复。\n\n"
            f"> 已收到您的测试消息：`{str(last_user)[:180]}`"
        )
        yield {"type": "delta", "content": fallback_text}
        yield {"type": "usage", "usage": {"prompt_tokens": 0, "completion_tokens": len(fallback_text) // 4, "total_tokens": len(fallback_text) // 4}}
        yield {"type": "done"}
        return

    url = conn.base_url.rstrip("/") + "/chat/completions"
    headers = {"Content-Type": "application/json", **(conn.extra_headers or {})}
    if conn.api_key:
        headers["Authorization"] = f"Bearer {conn.api_key}"

    payload: dict[str, Any] = {
        "model": upstream_model,
        "messages": messages,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    for k in ("temperature", "top_p", "max_tokens", "presence_penalty", "frequency_penalty"):
        if params and params.get(k) is not None:
            payload[k] = params[k]
    if tools:
        payload["tools"] = tools

    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(120.0, connect=15.0)) as client:
            async with client.stream("POST", url, headers=headers, json=payload) as resp:
                if resp.status_code >= 400:
                    err_body = (await resp.aread()).decode("utf-8", errors="replace")[:500]
                    yield {"type": "error", "message": f"Upstream error {resp.status_code}: {err_body}"}
                    return

                async for line in resp.aiter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    raw = line[5:].strip()
                    if raw == "[DONE]":
                        break
                    try:
                        chunk = json.loads(raw)
                    except json.JSONDecodeError:
                        continue

                    if chunk.get("usage"):
                        yield {"type": "usage", "usage": chunk["usage"]}

                    choices = chunk.get("choices") or []
                    if not choices:
                        continue
                    delta = choices[0].get("delta") or {}
                    if delta.get("reasoning_content"):
                        yield {"type": "reasoning", "content": delta["reasoning_content"]}
                    if delta.get("content"):
                        yield {"type": "delta", "content": delta["content"]}
                    if delta.get("tool_calls"):
                        yield {"type": "tool_calls", "tool_calls": delta["tool_calls"]}
    except Exception as exc:
        log.warning("Upstream completion stream error: %s", exc)
        yield {"type": "error", "message": str(exc)}
        return

    yield {"type": "done"}


async def complete_once(
    db: AsyncSession,
    model_id: str,
    messages: list[dict[str, Any]],
    params: dict[str, Any] | None = None,
) -> tuple[str, dict[str, Any]]:
    """Non-streaming helper used by Channel @AI, Automations, and Subagents."""
    custom, conn, upstream_id = await resolve_upstream_target(db, model_id)
    merged_params = {**(custom.params if custom else {}), **(params or {})}
    chunks: list[str] = []
    usage: dict[str, Any] = {}
    async for ev in stream_openai_completion(conn, upstream_id, messages, params=merged_params):
        if ev["type"] == "delta":
            chunks.append(ev["content"])
        elif ev["type"] == "usage":
            usage = ev["usage"]
        elif ev["type"] == "error":
            chunks.append(f"[Error: {ev['message']}]")
    return "".join(chunks), usage
