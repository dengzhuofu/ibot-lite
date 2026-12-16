"""Health check endpoint verifying database and pgvector availability."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db

router = APIRouter()


@router.get("/health")
async def health_check(db: AsyncSession = Depends(get_db)):
    settings = get_settings()
    db_ok = False
    pgvector_version = None
    try:
        await db.execute(text("SELECT 1"))
        db_ok = True
        res = await db.execute(
            text("SELECT extversion FROM pg_extension WHERE extname = 'vector'")
        )
        pgvector_version = res.scalar_one_or_none()
    except Exception:
        pass

    return {
        "status": "ok" if db_ok else "degraded",
        "app": settings.app_name,
        "version": settings.app_version,
        "database": "connected" if db_ok else "error",
        "pgvector": pgvector_version,
        "vector_db": settings.vector_db,
        "web_search_engines": ["tavily", "searxng"],
    }
