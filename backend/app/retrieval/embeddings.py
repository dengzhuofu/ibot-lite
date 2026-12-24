"""Real embedding generator supporting OpenAI-compatible APIs, Ollama /api/embed,
optional local SentenceTransformer models, and deterministic 384-d Chinese/English n-gram fallback.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import math
import re
from typing import Any

import httpx

log = logging.getLogger(__name__)

_TOKEN_RE = re.compile(r"[\u4e00-\u9fff]|[a-zA-Z0-9_]+")
_ST_CACHE: dict[str, Any] = {}


def _l2_normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]


def _fit_dimension(vec: list[float], target_dim: int | None) -> list[float]:
    if not target_dim or len(vec) == target_dim:
        return _l2_normalize(vec)
    if len(vec) > target_dim:
        return _l2_normalize(vec[:target_dim])
    return _l2_normalize(vec + [0.0] * (target_dim - len(vec)))


def local_hash_embedding(text: str, dim: int = 384) -> list[float]:
    """Fast, zero-dependency 384-d normalized Chinese/English n-gram projection."""
    vec = [0.0] * dim
    tokens = _TOKEN_RE.findall(text.lower())
    if not tokens:
        vec[0] = 1.0
        return vec

    features = list(tokens)
    for i in range(len(tokens) - 1):
        features.append(f"{tokens[i]}_{tokens[i + 1]}")

    for feat in features:
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        bucket = int.from_bytes(digest[:4], "little") % dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        vec[bucket] += sign

    return _l2_normalize(vec)


def _embed_sentence_transformer_sync(model_name: str, texts: list[str]) -> list[list[float]]:
    from sentence_transformers import SentenceTransformer

    st = _ST_CACHE.get(model_name)
    if st is None:
        st = SentenceTransformer(model_name)
        _ST_CACHE[model_name] = st
    arr = st.encode(texts, normalize_embeddings=True)
    return [row.tolist() for row in arr]


async def _embed_openai_batch(
    client: httpx.AsyncClient,
    api_base: str,
    api_key: str | None,
    model: str,
    batch: list[str],
) -> list[list[float]]:
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    resp = await client.post(
        api_base.rstrip("/") + "/embeddings",
        headers=headers,
        json={"model": model, "input": batch},
    )
    resp.raise_for_status()
    data = resp.json()
    items = sorted(data.get("data", []), key=lambda x: x.get("index", 0))
    return [item["embedding"] for item in items]


async def _embed_ollama_batch(
    client: httpx.AsyncClient,
    api_base: str,
    api_key: str | None,
    model: str,
    batch: list[str],
) -> list[list[float]]:
    base = api_base.rstrip("/")
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    # Modern Ollama (>=0.1.46) supports /api/embed with batch input
    url = base if base.endswith("/api/embed") else f"{base}/api/embed"
    resp = await client.post(url, headers=headers, json={"model": model, "input": batch})
    if resp.status_code == 404:
        # Fallback for older Ollama /api/embeddings (single prompt per request)
        out: list[list[float]] = []
        legacy_url = f"{base}/api/embeddings"
        for text in batch:
            r2 = await client.post(legacy_url, headers=headers, json={"model": model, "prompt": text})
            r2.raise_for_status()
            out.append(r2.json()["embedding"])
        return out
    resp.raise_for_status()
    data = resp.json()
    return data.get("embeddings") or []


async def embed_texts(
    texts: list[str],
    *,
    dim: int | None = 384,
    engine: str = "openai",
    api_base: str | None = None,
    api_key: str | None = None,
    model: str | None = None,
    batch_size: int = 16,
    concurrent_requests: int = 4,
    prefix: str = "",
) -> list[list[float]]:
    """Compute embeddings via OpenAI, Ollama, SentenceTransformer, or local-384 fallback."""
    if not texts:
        return []

    if prefix:
        texts = [f"{prefix}{t}" for t in texts]

    eng = (engine or "openai").strip().lower()
    mdl = (model or "local-384").strip()
    bsize = max(1, min(256, int(batch_size or 16)))
    conc = max(1, min(16, int(concurrent_requests or 4)))

    if eng in ("openai", "ollama") and api_base and mdl and mdl != "local-384":
        batches = [texts[i : i + bsize] for i in range(0, len(texts), bsize)]
        sem = asyncio.Semaphore(conc)
        try:
            async with httpx.AsyncClient(timeout=45.0) as client:
                async def _run_batch(b: list[str]) -> list[list[float]]:
                    async with sem:
                        if eng == "ollama":
                            return await _embed_ollama_batch(client, api_base, api_key, mdl, b)
                        return await _embed_openai_batch(client, api_base, api_key, mdl, b)

                results = await asyncio.gather(*(_run_batch(b) for b in batches))
                flat = [vec for group in results for vec in group]
                if len(flat) == len(texts):
                    return [_fit_dimension(v, dim) for v in flat]
                log.warning(
                    "Embedding engine %s returned %d vectors for %d texts; falling back to local-384",
                    eng,
                    len(flat),
                    len(texts),
                )
        except Exception as exc:
            log.warning(
                "Embedding API (%s %s) failed (%s); falling back to local-384",
                eng,
                api_base,
                exc,
            )

    if eng == "local" and mdl and mdl != "local-384":
        try:
            vecs = await asyncio.to_thread(_embed_sentence_transformer_sync, mdl, texts)
            if len(vecs) == len(texts):
                return [_fit_dimension(v, dim) for v in vecs]
        except Exception as exc:
            log.warning("Local SentenceTransformer (%s) failed (%s); falling back to local-384", mdl, exc)

    target_dim = dim or 384
    return [local_hash_embedding(t, dim=target_dim) for t in texts]
