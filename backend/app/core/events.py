"""Write one line of account activity (see app.models.auth_event)."""

import logging

from sqlalchemy.orm import Session

from app.models.auth_event import AuthEvent

logger = logging.getLogger(__name__)


def log_event(
    db: Session,
    action: str,
    *,
    user_id: int | None = None,
    actor: str = "",
    detail: str = "",
    ip: str = "",
) -> None:
    """Add the event and commit it; a failure is logged and never stops the request."""
    try:
        db.add(
            AuthEvent(
                user_id=user_id,
                actor=actor[:255],
                action=action[:60],
                detail=detail[:255],
                ip=ip[:64],
            )
        )
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Could not write auth event %s", action)
