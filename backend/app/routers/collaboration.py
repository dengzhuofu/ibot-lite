"""Notes, Calendar, Automations, and Notifications routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_verified_user
from app.models.auth import User
from app.models.base import epoch_now
from app.models.collaboration import (
    AutomationRecord,
    AutomationRun,
    CalendarEvent,
    CalendarRecord,
    ChannelMessage,
    NoteRecord,
    NotificationRecord,
)
from app.services.chat_engine import complete_once
from app.services.usage_metering import record_model_usage_log
from app.services.mailer import create_notification, send_email

notes_router = APIRouter()
calendar_router = APIRouter()
automations_router = APIRouter()
notifications_router = APIRouter()


class NotePayload(BaseModel):
    title: str = "Untitled Note"
    content: str = ""
    tags: list[str] = Field(default_factory=list)
    pinned: bool = False


@notes_router.get("/")
async def list_notes(
    q: str = Query(default="", max_length=120),
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(NoteRecord).where(NoteRecord.user_id == user.id)
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(NoteRecord.title.ilike(like) | NoteRecord.content.ilike(like))
    rows = (
        await db.execute(stmt.order_by(desc(NoteRecord.pinned), desc(NoteRecord.updated_at)))
    ).scalars().all()
    return [
        {
            "id": n.id,
            "title": n.title,
            "content": n.content,
            "tags": n.tags or [],
            "pinned": n.pinned,
            "created_at": n.created_at,
            "updated_at": n.updated_at,
        }
        for n in rows
    ]


@notes_router.post("/", status_code=status.HTTP_201_CREATED)
async def create_note(
    body: NotePayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    n = NoteRecord(
        user_id=user.id,
        title=body.title.strip() or "Untitled Note",
        content=body.content,
        tags=body.tags,
        pinned=body.pinned,
        created_at=now,
        updated_at=now,
    )
    db.add(n)
    await db.commit()
    return {
        "id": n.id,
        "title": n.title,
        "content": n.content,
        "tags": n.tags,
        "pinned": n.pinned,
        "created_at": n.created_at,
        "updated_at": n.updated_at,
    }


@notes_router.patch("/{note_id}")
async def update_note(
    note_id: str,
    body: NotePayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    n = (
        await db.execute(select(NoteRecord).where(NoteRecord.id == note_id, NoteRecord.user_id == user.id))
    ).scalar_one_or_none()
    if n is None:
        raise HTTPException(status_code=404, detail="Note not found.")
    n.title = body.title.strip() or n.title
    n.content = body.content
    n.tags = body.tags
    n.pinned = body.pinned
    n.updated_at = epoch_now()
    await db.commit()
    return {
        "id": n.id,
        "title": n.title,
        "content": n.content,
        "tags": n.tags,
        "pinned": n.pinned,
        "created_at": n.created_at,
        "updated_at": n.updated_at,
    }


@notes_router.delete("/{note_id}")
async def delete_note(
    note_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    n = (
        await db.execute(select(NoteRecord).where(NoteRecord.id == note_id, NoteRecord.user_id == user.id))
    ).scalar_one_or_none()
    if n is None:
        raise HTTPException(status_code=404, detail="Note not found.")
    await db.delete(n)
    await db.commit()
    return {"status": "ok"}


class EventPayload(BaseModel):
    calendar_id: str | None = None
    title: str = Field(min_length=1, max_length=255)
    description: str = ""
    location: str = ""
    start_at: int
    end_at: int
    all_day: bool = False
    recurrence: str | None = None
    attendees: list[str] = Field(default_factory=list)
    reminder_minutes: int = 15


async def _ensure_default_calendar(db: AsyncSession, user: User) -> CalendarRecord:
    cal = (
        await db.execute(
            select(CalendarRecord)
            .where(CalendarRecord.user_id == user.id)
            .order_by(CalendarRecord.is_default.desc(), CalendarRecord.created_at.asc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if cal is None:
        cal = CalendarRecord(
            user_id=user.id,
            name="Work Calendar",
            color="#0e385f",
            is_default=True,
            created_at=epoch_now(),
        )
        db.add(cal)
        await db.flush()
    return cal


@calendar_router.get("/events")
async def list_events(
    start_after: int | None = None,
    end_before: int | None = None,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    cal = await _ensure_default_calendar(db, user)
    await db.commit()
    stmt = select(CalendarEvent).where(CalendarEvent.user_id == user.id)
    if start_after is not None:
        stmt = stmt.where(CalendarEvent.end_at >= start_after)
    if end_before is not None:
        stmt = stmt.where(CalendarEvent.start_at <= end_before)
    rows = (await db.execute(stmt.order_by(CalendarEvent.start_at.asc()))).scalars().all()
    return {
        "calendar_id": cal.id,
        "events": [
            {
                "id": e.id,
                "calendar_id": e.calendar_id,
                "title": e.title,
                "description": e.description,
                "location": e.location,
                "start_at": e.start_at,
                "end_at": e.end_at,
                "all_day": e.all_day,
                "recurrence": e.recurrence,
                "attendees": e.attendees or [],
                "reminder_minutes": e.reminder_minutes,
            }
            for e in rows
        ],
    }


@calendar_router.post("/events", status_code=status.HTTP_201_CREATED)
async def create_event(
    body: EventPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    cal = await _ensure_default_calendar(db, user)
    now = epoch_now()
    ev = CalendarEvent(
        calendar_id=body.calendar_id or cal.id,
        user_id=user.id,
        title=body.title.strip(),
        description=body.description,
        location=body.location,
        start_at=body.start_at,
        end_at=body.end_at,
        all_day=body.all_day,
        recurrence=body.recurrence,
        attendees=body.attendees,
        reminder_minutes=body.reminder_minutes,
        created_at=now,
        updated_at=now,
    )
    db.add(ev)
    await db.commit()
    return {
        "id": ev.id,
        "calendar_id": ev.calendar_id,
        "title": ev.title,
        "description": ev.description,
        "location": ev.location,
        "start_at": ev.start_at,
        "end_at": ev.end_at,
        "all_day": ev.all_day,
        "reminder_minutes": ev.reminder_minutes,
    }


@calendar_router.delete("/events/{event_id}")
async def delete_event(
    event_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    ev = (
        await db.execute(
            select(CalendarEvent).where(CalendarEvent.id == event_id, CalendarEvent.user_id == user.id)
        )
    ).scalar_one_or_none()
    if ev is None:
        raise HTTPException(status_code=404, detail="Event not found.")
    await db.delete(ev)
    await db.commit()
    return {"status": "ok"}


class AutomationPayload(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str = ""
    cron_expr: str = "0 9 * * 1-5"
    prompt: str = Field(min_length=1)
    model_id: str | None = "default"
    knowledge_ids: list[str] = Field(default_factory=list)
    mcp_server_ids: list[str] = Field(default_factory=list)
    notify_channel_id: str | None = None
    notify_email: str | None = None
    is_active: bool = True


@automations_router.get("/")
async def list_automations(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(AutomationRecord)
    if user.role != "admin":
        stmt = stmt.where(AutomationRecord.user_id == user.id)
    rows = (await db.execute(stmt.order_by(desc(AutomationRecord.updated_at)))).scalars().all()
    return [
        {
            "id": a.id,
            "name": a.name,
            "description": a.description,
            "cron_expr": a.cron_expr,
            "prompt": a.prompt,
            "model_id": a.model_id,
            "knowledge_ids": a.knowledge_ids or [],
            "mcp_server_ids": a.mcp_server_ids or [],
            "notify_channel_id": a.notify_channel_id,
            "notify_email": a.notify_email,
            "is_active": a.is_active,
            "last_run_at": a.last_run_at,
            "created_at": a.created_at,
        }
        for a in rows
    ]


@automations_router.post("/", status_code=status.HTTP_201_CREATED)
async def create_automation(
    body: AutomationPayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    now = epoch_now()
    rec = AutomationRecord(
        user_id=user.id,
        name=body.name.strip(),
        description=body.description,
        cron_expr=body.cron_expr.strip(),
        prompt=body.prompt,
        model_id=body.model_id,
        knowledge_ids=body.knowledge_ids,
        mcp_server_ids=body.mcp_server_ids,
        notify_channel_id=body.notify_channel_id,
        notify_email=body.notify_email,
        is_active=body.is_active,
        created_at=now,
        updated_at=now,
    )
    db.add(rec)
    await db.commit()
    return {"id": rec.id, "name": rec.name, "cron_expr": rec.cron_expr}


class AutomationUpdatePayload(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    cron_expr: str | None = None
    prompt: str | None = None
    model_id: str | None = None
    notify_channel_id: str | None = None
    notify_email: str | None = None
    is_active: bool | None = None


@automations_router.patch("/{auto_id}")
async def update_automation(
    auto_id: str,
    body: AutomationUpdatePayload,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(AutomationRecord).where(AutomationRecord.id == auto_id)
    if user.role != "admin":
        stmt = stmt.where(AutomationRecord.user_id == user.id)
    rec = (await db.execute(stmt)).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail="Automation not found.")
    if body.name is not None:
        rec.name = body.name.strip()
    if body.description is not None:
        rec.description = body.description
    if body.cron_expr is not None:
        rec.cron_expr = body.cron_expr.strip()
    if body.prompt is not None:
        rec.prompt = body.prompt
    if body.model_id is not None:
        rec.model_id = body.model_id
    if body.notify_channel_id is not None:
        rec.notify_channel_id = body.notify_channel_id
    if body.notify_email is not None:
        rec.notify_email = body.notify_email
    if body.is_active is not None:
        rec.is_active = body.is_active
    rec.updated_at = epoch_now()
    await db.commit()
    return {
        "id": rec.id,
        "name": rec.name,
        "is_active": rec.is_active,
        "cron_expr": rec.cron_expr,
    }


@automations_router.post("/{auto_id}/run")
async def run_automation_now(
    auto_id: str,
    _user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    auto = (
        await db.execute(select(AutomationRecord).where(AutomationRecord.id == auto_id))
    ).scalar_one_or_none()
    if auto is None:
        raise HTTPException(status_code=404, detail="Automation not found.")

    started = epoch_now()
    run = AutomationRun(automation_id=auto.id, status="running", started_at=started)
    db.add(run)
    await db.flush()

    try:
        output, auto_usage = await complete_once(
            db,
            auto.model_id or "default",
            [
                {"role": "system", "content": f"Scheduled Enterprise Automation: {auto.name}"},
                {"role": "user", "content": auto.prompt},
            ],
            raise_on_error=True,
        )
        await record_model_usage_log(
            user_id=auto.user_id,
            model_id=auto.model_id or "default",
            chat_id=auto.id,
            message_id=run.id,
            source="api",
            usage=auto_usage,
        )
        run.status = "success"
        run.output = output
        run.finished_at = epoch_now()
        auto.last_run_at = run.finished_at

        await create_notification(
            db,
            user_id=auto.user_id,
            title=f"Automation completed: {auto.name}",
            content=output[:400],
            category="automation",
            link="/automations",
        )

        if auto.notify_channel_id:
            db.add(
                ChannelMessage(
                    channel_id=auto.notify_channel_id,
                    author_name=f"Automation - {auto.name}",
                    is_ai=True,
                    model_id=auto.model_id,
                    content=output,
                    created_at=epoch_now(),
                    updated_at=epoch_now(),
                )
            )

        if auto.notify_email:
            try:
                await send_email(db, auto.notify_email, f"[iBot Automation] {auto.name}", output)
            except Exception:
                pass
    except Exception as exc:
        run.status = "failed"
        run.error = str(exc)
        run.finished_at = epoch_now()

    await db.commit()
    return {
        "id": run.id,
        "status": run.status,
        "output": run.output,
        "error": run.error,
        "started_at": run.started_at,
        "finished_at": run.finished_at,
    }


@automations_router.get("/{auto_id}/runs")
async def list_automation_runs(
    auto_id: str,
    _user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(AutomationRun)
            .where(AutomationRun.automation_id == auto_id)
            .order_by(desc(AutomationRun.started_at))
            .limit(30)
        )
    ).scalars().all()
    return [
        {
            "id": r.id,
            "status": r.status,
            "output": r.output,
            "error": r.error,
            "started_at": r.started_at,
            "finished_at": r.finished_at,
        }
        for r in rows
    ]


@automations_router.delete("/{auto_id}")
async def delete_automation(
    auto_id: str,
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    auto = (
        await db.execute(select(AutomationRecord).where(AutomationRecord.id == auto_id))
    ).scalar_one_or_none()
    if auto is None:
        raise HTTPException(status_code=404, detail="Automation not found.")
    if user.role != "admin" and auto.user_id != user.id:
        raise HTTPException(status_code=403, detail="Not authorized.")
    await db.delete(auto)
    await db.commit()
    return {"status": "ok"}


@notifications_router.get("/")
async def list_notifications(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(NotificationRecord)
            .where(NotificationRecord.user_id == user.id)
            .order_by(desc(NotificationRecord.created_at))
            .limit(50)
        )
    ).scalars().all()
    unread = sum(1 for r in rows if not r.is_read)
    return {
        "unread_count": unread,
        "items": [
            {
                "id": r.id,
                "title": r.title,
                "content": r.content,
                "category": r.category,
                "link": r.link,
                "is_read": r.is_read,
                "created_at": r.created_at,
            }
            for r in rows
        ],
    }


@notifications_router.post("/read-all")
async def mark_all_read(
    user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.execute(
            select(NotificationRecord).where(
                NotificationRecord.user_id == user.id,
                NotificationRecord.is_read.is_(False),
            )
        )
    ).scalars().all()
    for r in rows:
        r.is_read = True
    await db.commit()
    return {"status": "ok"}
