"""SMTP email sender and in-app notification helper."""

from __future__ import annotations

import asyncio
import logging
import smtplib
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.auth import SystemConfig
from app.models.base import epoch_now
from app.models.collaboration import NotificationRecord

log = logging.getLogger(__name__)


async def get_smtp_config(db: AsyncSession) -> dict[str, Any]:
    """Load persisted SMTP settings from system_config."""
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "smtp_settings"))
    ).scalar_one_or_none()
    return dict(row.value) if row and isinstance(row.value, dict) else {}


def _send_smtp_sync(cfg: dict[str, Any], to_email: str, subject: str, body: str) -> None:
    host = (cfg.get("host") or "").strip()
    port = int(cfg.get("port") or 587)
    username = (cfg.get("username") or "").strip()
    password = cfg.get("password") or ""
    sender = (cfg.get("from_email") or username).strip()
    from_name = (cfg.get("from_name") or "").strip()
    encryption = (cfg.get("encryption") or ("starttls" if cfg.get("use_tls", True) else "none")).strip().lower()
    timeout = max(3, min(120, int(cfg.get("timeout") or 20)))

    if not host or not sender:
        raise ValueError("SMTP host and sender address must be configured.")

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"{from_name} <{sender}>" if from_name else sender
    msg["To"] = to_email
    msg.attach(MIMEText(body, "plain", "utf-8"))

    if encryption == "ssl":
        with smtplib.SMTP_SSL(host, port, timeout=timeout) as server:
            if username and password:
                server.login(username, password)
            server.sendmail(sender, [to_email], msg.as_string())
    else:
        with smtplib.SMTP(host, port, timeout=timeout) as server:
            if encryption == "starttls":
                server.starttls()
            if username and password:
                server.login(username, password)
            server.sendmail(sender, [to_email], msg.as_string())


async def send_email(db: AsyncSession, to_email: str, subject: str, body: str) -> None:
    """Send a plain-text email asynchronously using configured SMTP settings."""
    cfg = await get_smtp_config(db)
    await asyncio.to_thread(_send_smtp_sync, cfg, to_email, subject, body)


async def create_notification(
    db: AsyncSession,
    *,
    user_id: str,
    title: str,
    content: str = "",
    category: str = "system",
    link: str | None = None,
) -> NotificationRecord:
    """Persist an in-app inbox notification record."""
    rec = NotificationRecord(
        user_id=user_id,
        title=title,
        content=content,
        category=category,
        link=link,
        is_read=False,
        created_at=epoch_now(),
    )
    db.add(rec)
    await db.flush()
    return rec
