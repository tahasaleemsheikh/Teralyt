
"""Teralyt API: authentication and account management (more routes come later)."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app import models  # noqa: F401  (registers the tables with Base)
from app.core.config import settings
from app.database import Base, engine
from app.routes.admin import router as admin_router
from app.routes.auth import router as auth_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create missing tables at start-up (local development). Existing tables
    # are never altered: a column change needs a migration (Alembic).
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(
    title="Teralyt API",
    version="1.0.0",
    description="Backend API for Teralyt authentication and application services.",
    lifespan=lifespan,
)

app.include_router(auth_router)
app.include_router(admin_router)

# The local site and the GitHub Pages site may call the API. Credentials are
# allowed so the browser sends the refresh-token cookie to /auth.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.get("/")
def root():
    return {
        "message": "Welcome to Teralyt API",
        "status": "running",
    }


@app.get("/health")
def health_check():
    return {
        "status": "healthy",
        "service": "teralyt-api",
    }


@app.get("/health/db")
def database_health_check():
    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))

    return {
        "status": "connected",
        "database": "teralyt_db",
    }
