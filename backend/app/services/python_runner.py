"""Inline Python Tools/Functions loader, Valves schema extractor, and Subagent orchestrator."""

from __future__ import annotations

import inspect
from typing import Any

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.chat_engine import complete_once


def extract_tool_specs(code: str) -> list[dict[str, Any]]:
    """Inspect a Python Tools class and return callable method specifications."""
    namespace: dict[str, Any] = {}
    exec(compile(code, "<ibot_tool>", "exec"), namespace)
    tools_cls = namespace.get("Tools")
    if tools_cls is None:
        return []
    specs: list[dict[str, Any]] = []
    for name, fn in inspect.getmembers(tools_cls, predicate=inspect.isfunction):
        if name.startswith("_"):
            continue
        sig = inspect.signature(fn)
        params = [p for p in sig.parameters if p != "self" and not p.startswith("__")]
        specs.append(
            {
                "name": name,
                "description": (inspect.getdoc(fn) or "").strip(),
                "parameters": params,
            }
        )
    return specs


def extract_valves_spec(code: str) -> dict[str, Any] | None:
    """Inspect Tools.Valves (or module-level Valves) Pydantic model and return JSON Schema."""
    if not (code or "").strip():
        return None
    namespace: dict[str, Any] = {}
    try:
        exec(compile(code, "<ibot_tool_valves>", "exec"), namespace)
    except Exception:
        return None
    tools_cls = namespace.get("Tools")
    valves_cls = getattr(tools_cls, "Valves", None) if tools_cls is not None else None
    if valves_cls is None:
        valves_cls = namespace.get("Valves")
    if valves_cls is None:
        return None
    if isinstance(valves_cls, type) and issubclass(valves_cls, BaseModel):
        return valves_cls.model_json_schema()
    # Fallback for plain class with annotations/defaults
    annotations = getattr(valves_cls, "__annotations__", {}) or {}
    props: dict[str, Any] = {}
    for field_name, field_type in annotations.items():
        if field_name.startswith("_"):
            continue
        default_val = getattr(valves_cls, field_name, "")
        t_str = str(field_type).lower()
        json_type = "string"
        if "bool" in t_str:
            json_type = "boolean"
        elif "int" in t_str:
            json_type = "integer"
        elif "float" in t_str:
            json_type = "number"
        elif "list" in t_str:
            json_type = "array"
        props[field_name] = {
            "title": field_name.replace("_", " ").title(),
            "type": json_type,
            "default": default_val,
        }
    return {"title": "Valves", "type": "object", "properties": props} if props else None


async def execute_python_tool(
    code: str,
    method_name: str,
    arguments: dict[str, Any],
    valves: dict[str, Any] | None = None,
) -> Any:
    """Execute a specific method on an inline Python Tools class with hydrated Valves."""
    namespace: dict[str, Any] = {}
    exec(compile(code, "<ibot_tool>", "exec"), namespace)
    tools_cls = namespace.get("Tools")
    if tools_cls is None:
        raise ValueError("Python tool module must define a `Tools` class.")
    instance = tools_cls()
    if valves and hasattr(tools_cls, "Valves"):
        valves_cls = getattr(tools_cls, "Valves")
        try:
            if isinstance(valves_cls, type) and issubclass(valves_cls, BaseModel):
                instance.valves = valves_cls(**valves)
            else:
                for k, v in valves.items():
                    setattr(getattr(instance, "valves", instance), k, v)
        except Exception:
            pass
    fn = getattr(instance, method_name, None)
    if fn is None or not callable(fn):
        raise ValueError(f"Tool method '{method_name}' not found.")
    result = fn(**arguments)
    if inspect.isawaitable(result):
        return await result
    return result


async def run_subagent_task(
    db: AsyncSession,
    *,
    model_id: str,
    role: str,
    task_prompt: str,
    context: str = "",
) -> dict[str, Any]:
    """Delegate a focused subtask to a specialized model/agent and return its structured result."""
    messages = [
        {
            "role": "system",
            "content": (
                f"You are an enterprise subagent acting as: {role}. "
                "Complete the assigned task concisely and accurately."
            ),
        },
        {
            "role": "user",
            "content": f"{task_prompt}\n\nContext:\n{context}" if context else task_prompt,
        },
    ]
    output, usage = await complete_once(db, model_id, messages)
    return {"role": role, "model_id": model_id, "output": output, "usage": usage}
