"""Streamable HTTP / JSON-RPC MCP Client for connecting enterprise MCP servers (e.g. SQL Server MCP)."""

from __future__ import annotations

import json
from typing import Any

import httpx


def _parse_mcp_response(resp: httpx.Response) -> dict[str, Any]:
    ctype = (resp.headers.get("content-type") or "").lower()
    if "text/event-stream" in ctype:
        for line in resp.text.splitlines():
            if line.startswith("data:"):
                payload = line[5:].strip()
                if payload:
                    try:
                        return json.loads(payload)
                    except json.JSONDecodeError:
                        continue
        return {}
    return resp.json()


async def mcp_rpc_call(
    url: str,
    method: str,
    params: dict[str, Any] | None = None,
    *,
    auth_token: str = "",
    extra_headers: dict[str, str] | None = None,
    timeout: float = 20.0,
) -> dict[str, Any]:
    """Perform a standard MCP JSON-RPC 2.0 call over Streamable HTTP."""
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        **(extra_headers or {}),
    }
    if auth_token:
        headers.setdefault("Authorization", f"Bearer {auth_token}")

    async with httpx.AsyncClient(timeout=timeout) as client:
        init_req = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": {"name": "ibot-lite", "version": "0.1.0"},
            },
        }
        init_resp = await client.post(url, headers=headers, json=init_req)
        session_id = init_resp.headers.get("mcp-session-id")
        if session_id:
            headers["Mcp-Session-Id"] = session_id

        rpc_req = {
            "jsonrpc": "2.0",
            "id": 2,
            "method": method,
            "params": params or {},
        }
        resp = await client.post(url, headers=headers, json=rpc_req)
        resp.raise_for_status()
        data = _parse_mcp_response(resp)
        if "error" in data:
            raise RuntimeError(f"MCP error: {data['error']}")
        return data.get("result") or {}


async def discover_mcp_tools(
    url: str,
    *,
    auth_token: str = "",
    extra_headers: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    result = await mcp_rpc_call(
        url,
        "tools/list",
        auth_token=auth_token,
        extra_headers=extra_headers,
    )
    return list(result.get("tools") or [])


async def invoke_mcp_tool(
    url: str,
    tool_name: str,
    arguments: dict[str, Any],
    *,
    auth_token: str = "",
    extra_headers: dict[str, str] | None = None,
) -> dict[str, Any]:
    return await mcp_rpc_call(
        url,
        "tools/call",
        params={"name": tool_name, "arguments": arguments},
        auth_token=auth_token,
        extra_headers=extra_headers,
    )
