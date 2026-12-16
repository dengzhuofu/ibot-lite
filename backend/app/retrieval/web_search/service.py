"""Enterprise dual-engine Web Search service supporting Tavily and SearXNG."""

from __future__ import annotations

import logging
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.auth import SystemConfig

log = logging.getLogger(__name__)


async def _load_search_config(db: AsyncSession) -> dict[str, Any]:
    s = get_settings()
    defaults = {
        "engine": s.web_search_engine,
        "tavily_api_key": s.tavily_api_key,
        "searxng_url": s.searxng_url,
        "max_results": 5,
    }
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "web_search_settings"))
    ).scalar_one_or_none()
    if row and isinstance(row.value, dict):
        return {**defaults, **row.value}
    return defaults


async def search_tavily(query: str, api_key: str, max_results: int = 5) -> list[dict[str, Any]]:
    if not api_key:
        raise ValueError("Tavily API key is not configured.")
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            "https://api.tavily.com/search",
            json={
                "api_key": api_key,
                "query": query,
                "max_results": max_results,
                "include_answer": False,
            },
        )
        resp.raise_for_status()
        data = resp.json()
    return [
        {
            "title": item.get("title", ""),
            "url": item.get("url", ""),
            "snippet": item.get("content", ""),
            "engine": "tavily",
        }
        for item in data.get("results", [])
    ]


async def search_searxng(query: str, base_url: str, max_results: int = 5) -> list[dict[str, Any]]:
    if not base_url:
        raise ValueError("SearXNG URL is not configured.")
    url = base_url.rstrip("/") + "/search"
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(
            url,
            params={"q": query, "format": "json", "language": "auto"},
        )
        resp.raise_for_status()
        data = resp.json()
    results = data.get("results", [])[:max_results]
    return [
        {
            "title": item.get("title", ""),
            "url": item.get("url", ""),
            "snippet": item.get("content", ""),
            "engine": "searxng",
        }
        for item in results
    ]


async def run_web_search(
    db: AsyncSession,
    query: str,
    engine_override: str | None = None,
    max_results: int | None = None,
) -> list[dict[str, Any]]:
    cfg = await _load_search_config(db)
    engine = (engine_override or cfg.get("engine") or "tavily").lower()
    limit = max_results or int(cfg.get("max_results") or 5)

    if engine == "searxng":
        return await search_searxng(query, cfg.get("searxng_url", ""), max_results=limit)
    return await search_tavily(query, cfg.get("tavily_api_key", ""), max_results=limit)
