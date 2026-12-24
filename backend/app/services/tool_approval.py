"""In-memory async coordinator for human-in-the-loop tool call approvals."""

from __future__ import annotations

import asyncio
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Literal

ApprovalAction = Literal["approve", "approve_all", "reject"]
ApprovalDecision = Literal["approve", "approve_all", "reject", "timeout"]


@dataclass
class PendingToolApproval:
    approval_id: str
    user_id: str
    chat_id: str | None
    tool_name: str
    label: str
    kind: str
    arguments: dict[str, Any]
    event: asyncio.Event = field(default_factory=asyncio.Event)
    loop: asyncio.AbstractEventLoop | None = None
    decision: ApprovalAction | None = None
    created_at: float = field(default_factory=time.monotonic)


_PENDING_APPROVALS: dict[str, PendingToolApproval] = {}


def create_tool_approval(
    *,
    user_id: str,
    chat_id: str | None,
    tool_name: str,
    label: str,
    kind: str,
    arguments: dict[str, Any],
) -> PendingToolApproval:
    approval_id = f"apr_{uuid.uuid4().hex}"
    try:
        running_loop: asyncio.AbstractEventLoop | None = asyncio.get_running_loop()
    except RuntimeError:
        running_loop = None
    pending = PendingToolApproval(
        approval_id=approval_id,
        user_id=user_id,
        chat_id=chat_id,
        tool_name=tool_name,
        label=label,
        kind=kind,
        arguments=arguments,
        loop=running_loop,
    )
    _PENDING_APPROVALS[approval_id] = pending
    return pending


def get_pending_approval(approval_id: str) -> PendingToolApproval | None:
    return _PENDING_APPROVALS.get(approval_id)


def resolve_tool_approval(
    approval_id: str,
    *,
    user_id: str,
    action: ApprovalAction,
) -> tuple[PendingToolApproval | None, str | None]:
    """Resolve a pending approval. Returns (pending, error_code)."""
    pending = _PENDING_APPROVALS.get(approval_id)
    if pending is None:
        return None, "not_found"
    if pending.user_id != user_id:
        return None, "forbidden"
    if pending.decision is not None:
        return pending, "already_resolved"
    pending.decision = action
    if pending.loop is not None and pending.loop.is_running():
        pending.loop.call_soon_threadsafe(pending.event.set)
    else:
        pending.event.set()
    return pending, None


def release_tool_approval(approval_id: str) -> None:
    _PENDING_APPROVALS.pop(approval_id, None)
