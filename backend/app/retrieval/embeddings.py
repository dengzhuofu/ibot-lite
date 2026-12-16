"""Embedding generator supporting OpenAI-compatible APIs with deterministic local 384-d fallback."""

from __future__ import annotations

import hashlib
import math
import re

import httpx

_TOKEN_RE = re.compile(r"[\u4e00-\u9fff]|[a-zA-Z0-9_]+")


def local_hash_embedding(text: str, dim: int = 384) -> list[float]:
    """Fast, zero-dependency 384-d normalized character/word n-gram projection for offline indexing."""
    vec = [0.0] * dim
    tokens = _TOKEN_RE.findall(text.lower())
    if not tokens:
        vec[0] = 1.0
        return vec

    # Include unigrams + bigrams for better Chinese/English phrase similarity
    features = list(tokens)
    for i in range(len(tokens) - 1):
        features.append(f"{tokens[i]}_{tokens[i + 1]}")

    for feat in features:
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        bucket = int.from_bytes(digest[:4], "little") % dim
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        vec[bucket] += sign

    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]


async def embed_texts(
    texts: list[str],
    *,
    dim: int = 384,
    api_base: str | None = None,
    api_key: str | None = None,
    model: str | None = None,
) -> list[list[float]]:
    """Compute embeddings via configured OpenAI-compatible endpoint or fall back to local 384-d vectors."""
    if api_base and model and model != "local-384":
        try:
            headers = {"Content-Type": "application/json"}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            async with httpx.AsyncClient(timeout=30.0) as client:
                resp = await client.post(
                    api_base.rstrip("/") + "/embeddings",
                    headers=headers,
                    json={"model": model, "input": texts},
                )
                resp.raise_for_status()
                data = resp.json()
                vectors = [item["embedding"] for item in data.get("data", [])]
                if len(vectors) == len(texts):
                    # Adjust dimension if needed to fit pgvector column
                    normalized: list[list[float]] = []
                    for v in vectors:
                        if len(v) >= dim:
                            normalized.append(v[:dim])
                        else:
                            normalized.append(v + [0.0] * (dim - len(v)))
                    return normalized
        except Exception:
            pass

    return [local_hash_embedding(t, dim=dim) for t in texts]
