"""Account activity: log in, failed log in, lock, sign up, approval, password changes.

Shown to the System Administrator; also gives each user's last log in.
"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class AuthEvent(Base):
    __tablename__ = "auth_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)

    # The account concerned (kept empty when the account is removed).
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )

    # Who did it: the user's own name, or the administrator's.
    actor: Mapped[str] = mapped_column(String(255), nullable=False, default="")

    action: Mapped[str] = mapped_column(String(60), nullable=False)

    detail: Mapped[str] = mapped_column(String(255), nullable=False, default="")

    ip: Mapped[str] = mapped_column(String(64), nullable=False, default="")

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
        index=True,
    )
