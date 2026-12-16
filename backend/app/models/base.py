"""Shared model helpers."""

from __future__ import annotations

import time
import uuid


def epoch_now() -> int:
    """Return current UTC Unix timestamp in seconds."""
    return int(time.time())


def new_id() -> str:
    """Return a canonical UUIDv4 string primary key."""
    return str(uuid.uuid4())
