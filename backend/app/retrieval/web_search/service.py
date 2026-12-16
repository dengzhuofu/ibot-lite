"""Enterprise dual-engine Web Search service supporting Tavily and SearXNG
with real enabled gate, domain include/exclude filtering, SSL verification, and proxy trust.
"""

from __future__ import annotations

import logging
from typing import Any
from urllib.parse import urlsplit

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.auth import SystemConfig

log = logging.getLogger(__name__)


async def _load_search_config(db: AsyncSession) -> dict[str, Any]:
    s = get_settings()
    defaults = {
        "enabled": True,
        "engine": s.web_search_engine,
        "tavily_api_key": s.tavily_api_key,
        "searxng_url": s.searxng_url,
        "max_results": 5,
        "domain_filter_list": "",
        "verify_ssl": True,
        "trust_proxy": False,
    }
    row = (
        await db.execute(select(SystemConfig).where(SystemConfig.key == "web_search_settings"))
    ).scalar_one_or_none()
    if row and isinstance(row.value, dict):
        return {**defaults, **row.value}
    return defaults


def _parse_domain_filters(raw: str) -> tuple[list[str], list[str]]:
    include: list[str] = []
    exclude: list[str] = []
    for part in (raw or "").split(","):
        token = part.strip().lower()
        if not token:
            continue
        if token.startswith("!"):
            d = token[1:].strip()
            if d:
                exclude.append(d)
        else:
            include.append(token)
    return include, exclude


def _filter_results_by_domain(
    results: list[dict[str, Any]],
    include: list[str],
    exclude: list[str],
) -> list[dict[str, Any]]:
    if not include and not exclude:
        return results
    out: list[dict[str, Any]] = []
    for item in results:
        host = (urlsplit(str(item.get("url") or "")).hostname or "").lower()
        if exclude and any(host == d or host.endswith(f".{d}") for d in exclude):
            continue
        if include and not any(host == d or host.endswith(f".{d}") for d in include):
            continue
        out.append(item)
    return out


async def search_tavily(
    query: str,
    api_key: str,
    max_results: int = 5,
    *,
    include_domains: list[str] | None = None,
    exclude_domains: list[str] | None = None,
    verify_ssl: bool = True,
    trust_proxy: bool = False,
) -> list[dict[str, Any]]:
    if not api_key:
        raise ValueError("Tavily API key is not configured.")
    payload: dict[str, Any] = {
        "api_key": api_key,
        "query": query,
        "max_results": max_results,
        "include_answer": False,
    }
    if include_domains:
        payload["include_domains"] = include_domains
    if exclude_domains:
        payload["exclude_domains"] = exclude_domains

    async with httpx.AsyncClient(timeout=15.0, verify=verify_ssl, trust_env=trust_proxy) as client:
        resp = await client.post("https://api.tavily.com/search", json=payload)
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


async def search_searxng(
    query: str,
    base_url: str,
    max_results: int = 5,
    *,
    verify_ssl: bool = True,
    trust_proxy: bool = False,
) -> list[dict[str, Any]]:
    if not base_url:
        raise ValueError("SearXNG URL is not configured.")
    url = base_url.rstrip("/") + "/search"
    async with httpx.AsyncClient(timeout=15.0, verify=verify_ssl, trust_env=trust_proxy) as client:
        resp = await client.get(
            url,
            params={"q": query, "format": "json", "language": "auto"},
        )
        resp.raise_for_status()
        data = resp.json()
    results = data.get("results", [])[: max_results * 2]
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
    if cfg.get("enabled") is False:
        return []

    engine = (engine_override or cfg.get("engine") or "tavily").lower()
    limit = max(1, min(20, int(max_results or cfg.get("max_results") or 5)))
    include, exclude = _parse_domain_filters(str(cfg.get("domain_filter_list") or ""))
    verify_ssl = bool(cfg.get("verify_ssl", True))
    trust_proxy = bool(cfg.get("trust_proxy", False))

    if engine == "searxng":
        hits = await search_searxng(
            query,
            cfg.get("searxng_url", ""),
            max_results=limit,
            verify_ssl=verify_ssl,
            trust_proxy=trust_proxy,
        )
        return _filter_results_by_domain(hits, include, exclude)[:limit]

    hits = await search_tavily(
        query,
        cfg.get("tavily_api_key", ""),
        max_results=limit,
        include_domains=include,
        exclude_domains=exclude,
        verify_ssl=verify_ssl,
        trust_proxy=trust_proxy,
    )
    return _filter_results_by_domain(hits, include, exclude)[:limit]
