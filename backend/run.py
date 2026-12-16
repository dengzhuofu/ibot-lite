"""Cross-platform Uvicorn launcher ensuring SelectorEventLoop on Windows for psycopg async."""

from __future__ import annotations

import argparse
import asyncio
import selectors
import socket
import sys

import uvicorn


def _create_dual_stack_sockets(host: str, port: int) -> list[socket.socket] | None:
    """Create both IPv4 and IPv6 listening sockets for wildcard host binds."""
    if host not in ("0.0.0.0", "::", "localhost"):
        return None
    sockets: list[socket.socket] = []

    v4_addr = "127.0.0.1" if host == "localhost" else "0.0.0.0"
    try:
        s4 = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s4.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s4.bind((v4_addr, port))
        s4.listen(2048)
        s4.setblocking(False)
        sockets.append(s4)
    except OSError:
        pass

    v6_addr = "::1" if host == "localhost" else "::"
    try:
        s6 = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
        s6.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s6.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        s6.bind((v6_addr, port))
        s6.listen(2048)
        s6.setblocking(False)
        sockets.append(s6)
    except OSError:
        pass

    return sockets or None


def main() -> None:
    parser = argparse.ArgumentParser(description="Run iBot Lite FastAPI backend")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8091)
    parser.add_argument("--reload", action="store_true")
    args = parser.parse_args()

    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

    config = uvicorn.Config(
        "app.main:app",
        host=args.host,
        port=args.port,
        reload=args.reload,
        loop="asyncio",
    )
    server = uvicorn.Server(config)
    sockets = None if args.reload else _create_dual_stack_sockets(args.host, args.port)

    if sys.platform == "win32":
        asyncio.run(
            server.serve(sockets=sockets),
            loop_factory=lambda: asyncio.SelectorEventLoop(selectors.SelectSelector()),
        )
    else:
        asyncio.run(server.serve(sockets=sockets))


if __name__ == "__main__":
    main()
