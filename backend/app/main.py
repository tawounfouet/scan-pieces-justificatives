import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .api import documents, library, misc
from .config import get_settings
from .db import init_db

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()  # MVP: create tables at start-up. Move to Alembic migrations before production data.
    yield


app = FastAPI(
    title="Scan de pièces justificatives",
    version="0.1.0",
    description="Ingestion unique des pièces justificatives, extraction, contrôles et distribution vers les outils.",
    lifespan=lifespan,
)
settings = get_settings()
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins.split(","), allow_methods=["*"], allow_headers=["*"])
app.include_router(documents.router)
app.include_router(library.router)
app.include_router(misc.router)


def problem(status: int, title: str, detail: str | None, request: Request) -> JSONResponse:
    """Errors in RFC 9457 format (application/problem+json)."""
    return JSONResponse({"type": "about:blank", "title": title, "status": status, "detail": detail,
                         "instance": str(request.url.path)}, status_code=status, media_type="application/problem+json")


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    return problem(exc.status_code, "Erreur", str(exc.detail), request)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    return problem(422, "Requête invalide", "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()), request)


@app.get("/health", tags=["misc"])
def health():
    return {"status": "ok", "extractor": settings.extractor, "llm": settings.llm, "storage": settings.storage_backend}
