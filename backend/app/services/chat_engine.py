"""Unified OpenAI-compatible streaming chat engine with context compaction, RAG, web search, memory, and MCP/tool orchestration."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections.abc import AsyncGenerator
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.auth import SystemConfig, User
from app.models.chat import ModelConnection, ModelRecord
from app.models.extensions import MemoryRecord, SkillRecord

log = logging.getLogger(__name__)


def _extract_message_text(content: Any) -> str:
    if isinstance(content, list):
        parts = [
            str(item.get("text", ""))
            for item in content
            if isinstance(item, dict) and item.get("type") == "text"
        ]
        img_count = sum(
            1
            for item in content
            if isinstance(item, dict) and item.get("type") in ("image_url", "input_image")
        )
        text = "\n".join(p for p in parts if p)
        if img_count:
            suffix = f"[{img_count} image attachment(s)]"
            return f"{text} {suffix}".strip() if text else suffix
        return text
    return str(content or "")


def compact_conversation_messages(
    messages: list[dict[str, Any]],
    max_chars: int = 36000,
    keep_recent: int = 10,
) -> tuple[list[dict[str, Any]], bool]:
    """Compact older turns into a structured rolling summary when conversation exceeds threshold."""
    total_chars = sum(len(_extract_message_text(m.get("content", ""))) for m in messages)
    if total_chars <= max_chars or len(messages) <= keep_recent + 1:
        return messages, False

    system_msgs = [m for m in messages if m.get("role") == "system"]
    non_system = [m for m in messages if m.get("role") != "system"]
    older = non_system[:-keep_recent]
    recent = non_system[-keep_recent:]

    summary_lines = []
    for m in older:
        role = m.get("role", "user")
        snippet = _extract_message_text(m.get("content", "")).replace("\n", " ").strip()[:240]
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


async def _resolve_default_model_id(db: AsyncSession) -> str | None:
    """Resolve the effective default model id from admin settings, active models, or cached upstream models."""
    cfg_row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "models_defaults"))
    ).scalar_one_or_none()
    if cfg_row and isinstance(cfg_row.value, dict):
        defaults = cfg_row.value.get("default_models")
        if isinstance(defaults, list):
            for candidate in defaults:
                if isinstance(candidate, str) and candidate.strip() and candidate.strip().lower() != "default":
                    return candidate.strip()

    first_model = (
        await db.execute(
            select(ModelRecord)
            .where(ModelRecord.is_active.is_(True))
            .order_by(ModelRecord.position.asc(), ModelRecord.name.asc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if first_model and first_model.id and first_model.id.strip().lower() != "default":
        return first_model.id

    conns = (
        await db.execute(select(ModelConnection).where(ModelConnection.is_active.is_(True)))
    ).scalars().all()
    for c in conns:
        for item in c.cached_models or []:
            if isinstance(item, dict):
                mid = str(item.get("id") or "").strip()
                if mid and mid.lower() != "default":
                    return mid
    return None


async def resolve_upstream_target(
    db: AsyncSession,
    model_id: str | None,
) -> tuple[ModelRecord | None, ModelConnection | None, str]:
    """Resolve custom model record, upstream connection, and actual upstream model id."""
    effective_id = (model_id or "").strip()
    if not effective_id or effective_id.lower() == "default":
        resolved = await _resolve_default_model_id(db)
        if resolved:
            effective_id = resolved

    custom = (
        (await db.execute(select(ModelRecord).where(ModelRecord.id == effective_id))).scalar_one_or_none()
        if effective_id
        else None
    )
    upstream_id = (custom.base_model_id if custom and custom.base_model_id else effective_id)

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

    if conn is not None and (not upstream_id or upstream_id.lower() == "default"):
        for item in conn.cached_models or []:
            if isinstance(item, dict):
                mid = str(item.get("id") or "").strip()
                if mid and mid.lower() != "default":
                    upstream_id = mid
                    break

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
        last_user = next(
            (_extract_message_text(m.get("content", "")) for m in reversed(messages) if m.get("role") == "user"),
            "",
        )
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
    if params and isinstance(params.get("chat_template_kwargs"), dict):
        payload["chat_template_kwargs"] = params["chat_template_kwargs"]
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
    raise_on_error: bool = False,
) -> tuple[str, dict[str, Any]]:
    """Non-streaming helper used by Channel @AI, Automations, and Subagents."""
    custom, conn, upstream_id = await resolve_upstream_target(db, model_id)
    merged_params = {**(custom.params if custom else {}), **(params or {})}
    effective_messages = list(messages)
    if custom and custom.system_prompt and custom.system_prompt.strip():
        effective_messages = [
            {"role": "system", "content": custom.system_prompt.strip()},
            *effective_messages,
        ]
    chunks: list[str] = []
    usage: dict[str, Any] = {}
    async for ev in stream_openai_completion(conn, upstream_id, effective_messages, params=merged_params):
        if ev["type"] == "delta":
            chunks.append(ev["content"])
        elif ev["type"] == "usage":
            usage = ev["usage"]
        elif ev["type"] == "error":
            if raise_on_error:
                raise RuntimeError(str(ev["message"]))
            chunks.append(f"[Error: {ev['message']}]")
    return "".join(chunks), usage


def clean_generated_title(raw_title: str | None) -> str:
    """Sanitize raw LLM output into a clean, single-line summarizing chat title."""
    if not raw_title:
        return ""
    text = str(raw_title)
    # Strip closed and unclosed <think> reasoning tags
    text = re.sub(r"<think>[\s\S]*?</think>", "", text, flags=re.IGNORECASE)
    text = re.sub(r"<think>[\s\S]*$", "", text, flags=re.IGNORECASE).strip()
    if not text:
        return ""

    # Support JSON responses (e.g. Open WebUI custom prompts returning {"title": "..."})
    if text.startswith("{"):
        try:
            parsed = json.loads(text)
            if isinstance(parsed, dict) and isinstance(parsed.get("title"), str):
                text = parsed["title"].strip()
        except Exception:
            m = re.search(r'"title"\s*:\s*"([^"]+)"', text)
            if m:
                text = m.group(1).strip()

    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if not lines:
        return ""
    cleaned = lines[0]

    # Reject error echoes
    if cleaned.startswith("[Error:") or cleaned.lower().startswith("error:"):
        return ""

    # Strip common prefixes / list markers
    cleaned = re.sub(r"^[\d\-\*\•\.]+\s+", "", cleaned)
    cleaned = re.sub(
        r"^(?:对话标题|会话标题|标题|主题|总结|摘要|chat\s*title|title|topic|summary)\s*[:：\-—]\s*",
        "",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = cleaned.strip(" \"'`#*《》【】[]()（）<>：:。.!！?？-—·")
    # Collapse internal whitespace
    cleaned = re.sub(r"\s+", " ", cleaned).strip()

    if not cleaned or len(cleaned) < 2:
        return ""

    has_cjk = any("\u4e00" <= ch <= "\u9fff" for ch in cleaned)
    max_len = 22 if has_cjk else 52
    if len(cleaned) > max_len:
        if has_cjk:
            cleaned = cleaned[:max_len].rstrip(" ,;：:、-—")
        else:
            cut = cleaned[:max_len]
            if " " in cut:
                cut = cut.rsplit(" ", 1)[0]
            cleaned = cut.rstrip(" ,;:-—")
    return cleaned


def build_title_transcript(messages: list[dict[str, Any]]) -> str:
    """Build a compact conversation transcript suitable for inductive title summarization."""
    meaningful: list[dict[str, Any]] = []
    for m in messages:
        role = str(m.get("role") or "").strip().lower()
        if role not in ("user", "assistant"):
            continue
        content = str(m.get("content") or "").strip()
        atts = m.get("attachments") or []
        att_names: list[str] = []
        if isinstance(atts, list):
            for a in atts:
                if isinstance(a, dict):
                    nm = str(a.get("filename") or a.get("name") or "").strip()
                    if nm and nm not in att_names:
                        att_names.append(nm)
        if not content and not att_names:
            continue
        meaningful.append({"role": role, "content": content, "attachments": att_names})

    if not meaningful:
        return ""

    # Use first 4 messages, or first 2 + latest 2 for longer chats so evolved topic is captured
    if len(meaningful) > 4:
        selected = meaningful[:2] + meaningful[-2:]
    else:
        selected = meaningful

    lines: list[str] = []
    for item in selected:
        role_label = "User" if item["role"] == "user" else "Assistant"
        text = item["content"]
        if item["role"] == "assistant":
            # Replace bulky fenced code blocks so natural-language summary stays within budget
            text = re.sub(r"```[\s\S]*?```", "[代码/内容片段]", text)
            text = re.sub(r"\n{3,}", "\n\n", text).strip()
            snippet = text[:600]
        else:
            snippet = text[:450]

        att_names = item["attachments"]
        if att_names:
            att_tag = f"[附件: {', '.join(att_names[:3])}]"
            snippet = f"{snippet} {att_tag}".strip() if snippet else att_tag

        if snippet:
            lines.append(f"{role_label}: {snippet}")

    return "\n".join(lines)


async def _run_title_completion(
    conn: ModelConnection,
    upstream_id: str,
    prompt: str,
    params: dict[str, Any],
    timeout_s: float,
) -> tuple[str, str | None]:
    """Run one streaming call for title generation and return (delta_text, error_msg)."""

    async def _collect() -> tuple[str, str | None]:
        chunks: list[str] = []
        err_msg: str | None = None
        async for ev in stream_openai_completion(
            conn=conn,
            upstream_model=upstream_id,
            messages=[{"role": "user", "content": prompt}],
            params=params,
        ):
            ev_type = ev.get("type")
            if ev_type == "delta":
                chunks.append(str(ev.get("content") or ""))
            elif ev_type == "error":
                err_msg = str(ev.get("message") or "unknown upstream error")
                break
        return "".join(chunks), err_msg

    return await asyncio.wait_for(_collect(), timeout=timeout_s)


async def generate_conversation_title(
    db: AsyncSession,
    model_id: str,
    messages: list[dict[str, Any]],
    *,
    respect_setting: bool = True,
) -> str | None:
    """Generate a concise, inductive summary title for a conversation (thinking-model safe)."""
    transcript = build_title_transcript(messages)
    if not transcript:
        return None

    iface_row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "interface_settings"))
    ).scalar_one_or_none()
    iface_cfg = iface_row.value if iface_row and isinstance(iface_row.value, dict) else {}

    if respect_setting and iface_cfg.get("enable_title_generation", True) is False:
        return None

    custom_tpl = str(iface_cfg.get("title_generation_prompt") or "").strip()
    if custom_tpl:
        prompt = custom_tpl
        replaced = False
        for token in ("{{MESSAGES:END:2}}", "{{MESSAGES:END:4}}", "{{MESSAGES}}"):
            if token in prompt:
                prompt = prompt.replace(token, transcript)
                replaced = True
        if not replaced:
            prompt = f"{prompt}\n\n{transcript}"
    else:
        prompt = (
            "请为以下对话生成一个简洁、高度归纳的主题标题。\n"
            "严格要求：\n"
            "1. 语言与对话主要语言一致（若用户仅上传文件或只有极短词，则与助手回复语言一致）。\n"
            "2. 提炼核心主题与业务/任务意图，输出概括性名词短语；严禁直接照抄用户原话、严禁原样照抄长文件名。\n"
            "3. 中文标题控制在 6～14 个字以内（例：HBI FW27 成本核算分析、HTML 卡片页面生成、银行30万存款日息计算、企业报销流程咨询）。\n"
            "4. 英文标题控制在 3～7 个词以内（例：HBI FW27 Costing Analysis、HTML Card Page Demo、Bank Deposit Daily Interest）。\n"
            "5. 只输出最终标题文本本身，不要包含引号、书名号、序号、前缀（如「标题：」）、Markdown 符号或句末标点。\n\n"
            f"{transcript}"
        )

    # Prefer admin-configured task_model if set, with automatic fallback to active chat model
    task_model = str(iface_cfg.get("task_model") or "").strip()
    candidate_models = list(dict.fromkeys(m for m in (task_model, model_id) if m))
    if not candidate_models:
        candidate_models = ["default"]

    for cand in candidate_models:
        try:
            _custom, conn, upstream_id = await resolve_upstream_target(db, cand)
            if conn is None:
                continue

            # Stage 1: Fast non-thinking attempt (works on Qwen3/3.5, vLLM, SGLang, llama.cpp, LiteLLM)
            try:
                raw, err = await _run_title_completion(
                    conn,
                    upstream_id,
                    prompt,
                    params={
                        "max_tokens": 128,
                        "temperature": 0.2,
                        "chat_template_kwargs": {"enable_thinking": False},
                    },
                    timeout_s=15.0,
                )
                if not err:
                    cleaned = clean_generated_title(raw)
                    if cleaned:
                        return cleaned
                else:
                    log.debug("Title gen stage-1 rejected by %s (%s); retrying default params", upstream_id, err[:160])
            except Exception as exc:
                log.debug("Title gen stage-1 failed on %s: %s", upstream_id, exc)

            # Stage 2: Universal fallback without chat_template_kwargs, with generous budget for thinking models
            try:
                raw, err = await _run_title_completion(
                    conn,
                    upstream_id,
                    prompt,
                    params={"max_tokens": 512, "temperature": 0.2},
                    timeout_s=25.0,
                )
                if not err:
                    cleaned = clean_generated_title(raw)
                    if cleaned:
                        return cleaned
                else:
                    log.warning("Title generation failed on %s: %s", upstream_id, err[:200])
            except Exception as exc:
                log.warning("Title generation stage-2 error on %s: %s", upstream_id, exc)
        except Exception as exc:
            log.warning("Title generation resolution error for model %s: %s", cand, exc)

    return None
