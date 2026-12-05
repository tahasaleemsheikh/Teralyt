"""Test set-up: SQLite in memory instead of PostgreSQL, emails captured instead
of sent, Google sign-in checked by a stand-in."""

import os

# Settings must exist before the app is imported.
os.environ.setdefault("DB_PASSWORD", "test")
os.environ.setdefault("OTP_PEPPER", "test-pepper")
os.environ.setdefault("JWT_SECRET_KEY", "test-secret-key-with-at-least-32-bytes!")
os.environ["GOOGLE_CLIENT_ID"] = "test-client.apps.googleusercontent.com"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, event  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app import models  # noqa: E402, F401
from app.core import email_service, google_auth  # noqa: E402
from app.core.dependencies import get_db  # noqa: E402
from app.core.rate_limit import limiter  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.database import Base  # noqa: E402
from app.main import app  # noqa: E402
from app.models.user import User  # noqa: E402

PASSWORD = "Terralyt2026"


@pytest.fixture
def db_session():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_connection, _):
        dbapi_connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    yield Session
    engine.dispose()


@pytest.fixture
def mail(monkeypatch):
    """Every email the app sends: list of (kind, to, code)."""
    sent = []
    monkeypatch.setattr(email_service, "send_verification_email",
                        lambda to, otp: sent.append(("verify", to, otp)))
    monkeypatch.setattr(email_service, "send_password_reset_email",
                        lambda to, otp: sent.append(("reset", to, otp)))
    monkeypatch.setattr(email_service, "send_account_exists_email",
                        lambda to: sent.append(("exists", to, None)))
    return sent


@pytest.fixture
def google(monkeypatch):
    """Set the claims the stand-in Google check returns; None makes it fail."""
    state = {"claims": None}

    def fake(credential):
        if state["claims"] is None:
            raise ValueError("bad token")
        return state["claims"]

    monkeypatch.setattr(google_auth, "verify_google_credential", fake)
    return state


@pytest.fixture
def client(db_session, mail, google):
    def override():
        db = db_session()
        try:
            yield db
        finally:
            db.close()

    limiter.reset()
    app.dependency_overrides[get_db] = override
    # Not used as a context manager, so the start-up step (create_all on
    # PostgreSQL) does not run.
    c = TestClient(app)
    yield c
    app.dependency_overrides.clear()
    limiter.reset()


@pytest.fixture
def make_user(db_session):
    def make(email, role="user", *, verified=True, approval=None, active=True,
             password=PASSWORD, name="Test User"):
        db = db_session()
        user = User(
            name=name,
            email=email,
            password_hash=hash_password(password),
            role=role,
            email_verified=verified,
            head_approval_status=approval
            or ("approved" if role == "head" else "not_required"),
            is_active=active,
            failed_login_attempts=0,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        db.close()
        return user

    return make


def login(client, email, password=PASSWORD):
    return client.post("/auth/login", json={"email": email, "password": password})


def bearer(response):
    return {"Authorization": "Bearer " + response.json()["access_token"]}


def use_cookie(client, token):
    """Send exactly this refresh token next (drop any newer one the client holds)."""
    from app.core.sessions import REFRESH_COOKIE

    client.cookies.clear()
    client.cookies.set(REFRESH_COOKIE, token)
