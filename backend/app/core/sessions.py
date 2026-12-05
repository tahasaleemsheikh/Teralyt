"""Signed-in sessions: a short JWT access token in the response body and a
refresh token in an httpOnly cookie that page scripts cannot read."""

from datetime import timedelta

from fastapi import Response
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import create_access_token, new_refresh_token, utcnow
from app.models.refresh_token import RefreshToken
from app.models.user import User

REFRESH_COOKIE = "terralyt_refresh"
COOKIE_PATH = "/auth"


def public_user(user: User) -> dict:
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user.role,
        "email_verified": user.email_verified,
        "head_approval_status": user.head_approval_status,
    }


def set_refresh_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        REFRESH_COOKIE,
        token,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        path=COOKIE_PATH,
    )


def clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        REFRESH_COOKIE,
        path=COOKIE_PATH,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        httponly=True,
    )


def start_session(db: Session, user: User, response: Response) -> dict:
    """Store a new refresh token, set its cookie and return the log in answer."""
    token, token_hash = new_refresh_token()
    db.add(
        RefreshToken(
            user_id=user.id,
            token_hash=token_hash,
            expires_at=utcnow() + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
        )
    )
    db.commit()
    set_refresh_cookie(response, token)

    return {
        "access_token": create_access_token(user_id=user.id, role=user.role),
        "token_type": "bearer",
        "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        "session_expires_in": settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400,
        "user": public_user(user),
    }


def revoke_all_sessions(db: Session, user_id: int) -> None:
    """End every signed-in browser of a user (they must log in again). Not committed."""
    now = utcnow()
    db.query(RefreshToken).filter(
        RefreshToken.user_id == user_id,
        RefreshToken.revoked_at.is_(None),
    ).update({RefreshToken.revoked_at: now}, synchronize_session=False)
