"""System Administrator: user accounts (approve Society Heads, disable, role,
temporary password, add, remove) and the account activity log.

Every route needs a logged-in administrator. An administrator cannot change or
remove their own account here, so the last administrator cannot lock everyone out.
"""

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.auth_dependencies import require_roles
from app.core.dependencies import get_db
from app.core.events import log_event
from app.core.rate_limit import client_ip
from app.core.security import aware, hash_password
from app.core.sessions import revoke_all_sessions
from app.models.auth_event import AuthEvent
from app.models.user import User
from app.schemas.auth import AdminCreateUser, AdminSetPassword, AdminUpdateUser

router = APIRouter(prefix="/admin", tags=["Administrator"])

ROLE_NAMES = {"user": "End User", "head": "Society Head", "admin": "System Administrator"}

require_admin = require_roles("admin")


def iso(value) -> str | None:
    value = aware(value)
    return value.isoformat() if value else None


def account_status(user: User) -> str:
    if not user.is_active:
        return "Disabled"
    if not user.email_verified:
        return "Unverified"
    if user.role == "head" and user.head_approval_status == "pending":
        return "Pending"
    if user.role == "head" and user.head_approval_status == "rejected":
        return "Rejected"
    return "Active"


def admin_view(user: User, last_login=None) -> dict:
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user.role,
        "status": account_status(user),
        "email_verified": user.email_verified,
        "head_approval_status": user.head_approval_status,
        "is_active": user.is_active,
        "locked": bool(user.locked_until),
        "created": iso(user.created_at),
        "lastLogin": iso(last_login),
    }


def other_user(db: Session, user_id: int, admin: User) -> User:
    if user_id == admin.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST,
                            "You cannot change your own account here.")
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Account not found.")
    return user


def who(user: User) -> str:
    return f"{user.name} ({user.email})"


@router.get("/users")
def list_users(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    last = dict(
        db.query(AuthEvent.user_id, func.max(AuthEvent.created_at))
        .filter(AuthEvent.action == "Logged in", AuthEvent.user_id.is_not(None))
        .group_by(AuthEvent.user_id)
        .all()
    )
    users = db.query(User).order_by(User.id).all()
    return [admin_view(u, last.get(u.id)) for u in users]


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(payload: AdminCreateUser, request: Request,
                db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    email = str(payload.email).strip().lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status.HTTP_409_CONFLICT,
                            "An account with this email already exists.")

    user = User(
        name=payload.name.strip(),
        email=email,
        password_hash=hash_password(payload.password),
        role=payload.role,
        # Made by an administrator: no email code, Society Heads already approved.
        email_verified=True,
        head_approval_status="approved" if payload.role == "head" else "not_required",
        is_active=True,
        failed_login_attempts=0,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    log_event(db, "Added user", user_id=user.id, actor=admin.name,
              detail=f"{who(user)}, {ROLE_NAMES[user.role]}", ip=client_ip(request))
    return admin_view(user)


@router.patch("/users/{user_id}")
def update_user(user_id: int, payload: AdminUpdateUser, request: Request,
                db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    user = other_user(db, user_id, admin)
    actions = []
    end_sessions = False

    if payload.role is not None and payload.role != user.role:
        user.role = payload.role
        # A Society Head made by an administrator needs no further approval.
        user.head_approval_status = "approved" if payload.role == "head" else "not_required"
        actions.append("Changed role to " + ROLE_NAMES[payload.role])
        end_sessions = True

    if payload.head_approval_status is not None:
        if user.role != "head":
            raise HTTPException(status.HTTP_400_BAD_REQUEST,
                                "Only Society Head accounts need approval.")
        if payload.head_approval_status != user.head_approval_status:
            user.head_approval_status = payload.head_approval_status
            actions.append({
                "approved": "Approved account",
                "rejected": "Rejected account",
                "pending": "Set account to pending",
            }[payload.head_approval_status])
            end_sessions = end_sessions or payload.head_approval_status != "approved"

    if payload.is_active is not None and payload.is_active != user.is_active:
        user.is_active = payload.is_active
        if payload.is_active:
            user.locked_until = None
            user.failed_login_attempts = 0
        actions.append("Enabled account" if payload.is_active else "Disabled account")
        end_sessions = end_sessions or not payload.is_active

    if end_sessions:
        revoke_all_sessions(db, user.id)
    db.commit()

    for action in actions:
        log_event(db, action, user_id=user.id, actor=admin.name, detail=who(user),
                  ip=client_ip(request))
    return admin_view(user)


@router.post("/users/{user_id}/password")
def set_password(user_id: int, payload: AdminSetPassword, request: Request,
                 db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Give an account a temporary password (the user should change it with Forgot password)."""
    user = other_user(db, user_id, admin)
    user.password_hash = hash_password(payload.password)
    user.failed_login_attempts = 0
    user.locked_until = None
    revoke_all_sessions(db, user.id)
    db.commit()

    log_event(db, "Reset password", user_id=user.id, actor=admin.name, detail=who(user),
              ip=client_ip(request))
    return admin_view(user)


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(user_id: int, request: Request,
                db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    user = other_user(db, user_id, admin)
    detail = who(user)
    db.delete(user)
    db.commit()
    log_event(db, "Removed user", actor=admin.name, detail=detail, ip=client_ip(request))


@router.get("/auth-events")
def auth_events(limit: int = Query(200, ge=1, le=1000),
                db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    events = (
        db.query(AuthEvent)
        .order_by(AuthEvent.created_at.desc(), AuthEvent.id.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": e.id,
            "at": iso(e.created_at),
            "by": e.actor,
            "action": e.action,
            "detail": e.detail,
            "ip": e.ip,
        }
        for e in events
    ]
