import logging
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from starlette.responses import FileResponse

from chakes.backend.api import router
from chakes.backend.server_identity import SERVER_NAME

# A no-op if logging is already configured (e.g. by the test runner).
logging.basicConfig(level=logging.INFO, format="%(levelname)s:%(name)s: %(message)s")
logging.getLogger(__name__).info("Server name: %s", SERVER_NAME)

app = FastAPI()
app.include_router(router)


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
        file = (root / path).resolve()
        if file.is_relative_to(root) and file.is_file():
            return FileResponse(file)
        return FileResponse(index_html)


_static_dir = Path(__file__).resolve().parent.parent.parent.parent / "static"
if _static_dir.is_dir():
    mount_frontend(app, _static_dir)
