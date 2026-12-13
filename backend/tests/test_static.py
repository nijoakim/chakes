"""SPA fallback / static file serving (app.mount_frontend)."""

import asyncio
from pathlib import Path
from collections.abc import MutableMapping
from typing import Any

import pytest
from fastapi import FastAPI

from chakes.backend.app import mount_frontend


@pytest.fixture()
def static_app(tmp_path: Path) -> FastAPI:
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("INDEX")
    (static / "favicon.ico").write_text("ICON")
    (static / "assets" / "app.js").write_text("JS")
    (tmp_path / "secret.txt").write_text("SECRET")
    (static / "link-out").symlink_to(tmp_path / "secret.txt")
    app = FastAPI()
    mount_frontend(app, static)
    return app


def _get(app: FastAPI, path: str) -> tuple[int, bytes]:
    """Send a raw ASGI GET so the path reaches the app exactly as a server
    (e.g. uvicorn, which percent-decodes but does not normalise `..`) would pass it."""
    out: list[MutableMapping[str, Any]] = []
    scope = {
        "type": "http",
        "method": "GET",
        "path": path,
        "raw_path": path.encode(),
        "query_string": b"",
        "headers": [],
        "http_version": "1.1",
        "scheme": "http",
        "server": ("test", 80),
        "root_path": "",
    }

    async def receive() -> dict[str, Any]:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message: MutableMapping[str, Any]) -> None:
        out.append(message)

    asyncio.run(app(scope, receive, send))
    return out[0]["status"], b"".join(m.get("body", b"") for m in out[1:])


def test_serves_index_for_unknown_route(static_app):
    assert _get(static_app, "/lobby/foo") == (200, b"INDEX")


def test_serves_existing_file(static_app):
    assert _get(static_app, "/favicon.ico") == (200, b"ICON")


def test_serves_assets(static_app):
    assert _get(static_app, "/assets/app.js") == (200, b"JS")


@pytest.mark.parametrize(
    "path", ["/../secret.txt", "/assets/../../secret.txt", "/x/../../secret.txt"]
)
def test_dot_segments_cannot_escape_static_dir(static_app, path):
    status, body = _get(static_app, path)
    assert b"SECRET" not in body
    assert status in (200, 404)


def test_symlink_out_of_static_dir_not_followed(static_app):
    status, body = _get(static_app, "/link-out")
    assert b"SECRET" not in body


def test_unknown_api_route_is_404_not_index(static_app):
    status, body = _get(static_app, "/api/does-not-exist")
    assert status == 404
    assert body != b"INDEX"


def test_nul_byte_in_path_serves_index_not_500(static_app):
    assert _get(static_app, "/a\x00b") == (200, b"INDEX")
