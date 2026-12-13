import asyncio
import contextlib
import logging
import math
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.responses import FileResponse

from chakes.backend.api import router, run_lobby_sweeper
from chakes.backend.server_identity import SERVER_NAME

# A no-op if logging is already configured (e.g. by the test runner).
logging.basicConfig(level=logging.INFO, format="%(levelname)s:%(name)s: %(message)s")
logging.getLogger(__name__).info("Server name: %s", SERVER_NAME)


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    sweeper = asyncio.create_task(run_lobby_sweeper())
    try:
        yield
    finally:
        sweeper.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await sweeper


app = FastAPI(lifespan=lifespan)
app.include_router(router)


def _json_safe(value: Any) -> Any:
    """Replace non-finite floats (not representable in JSON) with their repr."""
    if isinstance(value, float) and not math.isfinite(value):
        return repr(value)
    if isinstance(value, dict):
        return {k: _json_safe(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_json_safe(v) for v in value]
    return value


@app.exception_handler(RequestValidationError)
async def _request_validation_error(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    # Same body as FastAPI's default handler, but a rejected NaN / Infinity
    # echoed back in the error would otherwise make the 422 itself a 500.
    return JSONResponse(
        status_code=422,
        content={"detail": _json_safe(jsonable_encoder(exc.errors()))},
    )


def mount_frontend(app: FastAPI, static_dir: Path) -> None:
    """Serve the built frontend (Vite output) from `static_dir` with an SPA fallback.

    Only files inside `static_dir` are ever served: the request path is
    resolved and rejected if it escapes the directory (`..` segments, possibly
    percent-encoded, or symlinks pointing outside). Unknown `/api/...` paths
    get a 404 rather than index.html.
    """
    root = static_dir.resolve()
    index_html = root / "index.html"

    app.mount("/assets", StaticFiles(directory=root / "assets"), name="assets")

    @app.get("/{path:path}")
    async def spa_fallback(path: str) -> FileResponse:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not Found")
        # Serve the actual file if it exists (e.g. favicon.ico)
        try:
            file = (root / path).resolve()
            if file.is_relative_to(root) and file.is_file():
                return FileResponse(file)
        except (OSError, ValueError):  # e.g. an embedded NUL byte ("/%00")
            pass
        return FileResponse(index_html)


_static_dir = Path(__file__).resolve().parent.parent.parent.parent / "static"
if _static_dir.is_dir():
    mount_frontend(app, _static_dir)
