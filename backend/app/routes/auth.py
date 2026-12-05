"""Authentication: sign up with an emailed code, log in (password or Google),
refresh and log out, forgotten password.

Answers about an email address are the same whether or not an account exists,
so nobody can use these routes to find out who is registered. Every route has
a limit per client IP, and routes that send email a limit per address.
"""

import logging
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core import email_service, google_auth
from app.core.auth_dependencies import get_current_user
from app.core.config import settings
from app.core.dependencies import get_db
from app.core.events import log_event
from app.core.rate_limit import check, client_ip, per_ip
from app.core.security import (
    NO_PASSWORD,
    aware,
    generate_email_otp,
    hash_otp,
    hash_password,
    hash_refresh_token,
    utcnow,
    verify_otp,
    verify_password,
    waste_password_check,
)
from app.core.sessions import (
    REFRESH_COOKIE,
    clear_refresh_cookie,
    public_user,
    revoke_all_sessions,
    start_session,
)
from app.models.email_otp import EmailOTP
from app.models.refresh_token import RefreshToken
from app.models.user import User
from app.schemas.auth import (
    EmailRequest,
    GoogleLoginRequest,
    LoginRequest,
    ResetPasswordRequest,
    SignupRequest,
    VerifyEmailRequest,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["Authentication"])

CODE_MINUTES = 10
MAX_CODE_ATTEMPTS = 5
MAX_LOGIN_ATTEMPTS = 5
LOCK_MINUTES = 5
# A refresh token replaced less than this long ago is not treated as stolen:
# two tabs refreshing at the same moment both send it.
REFRESH_GRACE_SECONDS = 30

VERIFY = "email_verification"
RESET = "password_reset"


# ---------------------------------------------------------
# HELPERS
# ---------------------------------------------------------

def find_user(db: Session, email: str) -> User | None:
    return db.query(User).filter(User.email == email).first()


def normal_email(value) -> str:
    return str(value).strip().lower()


def email_quota(email: str) -> None:
    """At most one email per minute and five per hour to one address."""
    check(f"mail:min:{email}", 1, 60)
    check(f"mail:hour:{email}", 5, 3600)


def issue_code(db: Session, user: User, purpose: str) -> str:
    """Replace the user's code for this purpose with a new one; return it."""
    db.query(EmailOTP).filter(
        EmailOTP.user_id == user.id,
        EmailOTP.purpose == purpose,
    ).delete(synchronize_session=False)

    otp = generate_email_otp()
    db.add(
        EmailOTP(
            user_id=user.id,
            otp_hash=hash_otp(otp, user.id, purpose),
            purpose=purpose,
            expires_at=utcnow() + timedelta(minutes=CODE_MINUTES),
            attempts=0,
        )
    )
    db.commit()
    return otp


def bad_code(detail: str = "Invalid or expired code. Please request a new code.") -> HTTPException:
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail)


def consume_code(db: Session, user: User, purpose: str, otp: str) -> None:
    """Check the code; mark it used (the caller commits). Raises on a wrong code."""
    record = (
        db.query(EmailOTP)
        .filter(
            EmailOTP.user_id == user.id,
            EmailOTP.purpose == purpose,
            EmailOTP.consumed_at.is_(None),
        )
        .order_by(EmailOTP.created_at.desc())
        .first()
    )

    if not record:
        raise bad_code()

    if aware(record.expires_at) <= utcnow() or record.attempts >= MAX_CODE_ATTEMPTS:
        db.delete(record)
        db.commit()
        raise bad_code()

    if not verify_otp(otp, user.id, purpose, record.otp_hash):
        record.attempts += 1
        if record.attempts >= MAX_CODE_ATTEMPTS:
            db.delete(record)
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many incorrect attempts. Please request a new code.",
            )
        db.commit()
        raise bad_code("Invalid code.")

    record.consumed_at = utcnow()


def login_block(user: User) -> HTTPException | None:
    """Why this account may not log in now, or None."""
    if not user.is_active:
        return HTTPException(status.HTTP_403_FORBIDDEN, "This account is disabled.")

    if not user.email_verified:
        return HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Please verify your email before logging in.",
        )

    if user.role == "head" and user.head_approval_status == "rejected":
        return HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Your Society Head request was not approved. Contact the administrator.",
        )

    if user.role == "head" and user.head_approval_status != "approved":
        return HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Your Society Head account is awaiting administrator approval.",
        )

    return None


def send_or_503(send, *args) -> None:
    try:
        send(*args)
    except Exception:
        logger.exception("Email delivery failed")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The email could not be sent. Please try again later.",
        )


# ---------------------------------------------------------
# SIGNUP AND EMAIL VERIFICATION
# ---------------------------------------------------------

SIGNUP_SENT = {
    "message": "Verification code sent to your email.",
    "expires_in_seconds": CODE_MINUTES * 60,
}


@router.post(
    "/signup",
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(per_ip("signup", 20, 600))],
)
def signup(payload: SignupRequest, request: Request, db: Session = Depends(get_db)):
    email = normal_email(payload.email)
    ip = client_ip(request)
    email_quota(email)

    user = find_user(db, email)

    # A verified account already has this email: tell its owner by email and
    # answer as for a new account.
    if user and user.email_verified:
        try:
            email_service.send_account_exists_email(email)
        except Exception:
            logger.exception("Could not send account-exists email")
        log_event(db, "Sign up on existing account", user_id=user.id, actor=email, ip=ip)
        return {**SIGNUP_SENT, "email": email}

    created = user is None

    if created:
        user = User(email=email)
        db.add(user)

    # A new account, or one whose email was never verified: whoever proves the
    # email with the code owns it, with the details given now.
    user.name = payload.name.strip()
    user.password_hash = hash_password(payload.password)
    user.role = payload.role
    user.email_verified = False
    user.is_active = True
    user.head_approval_status = "pending" if payload.role == "head" else "not_required"
    user.failed_login_attempts = 0
    user.locked_until = None

    try:
        db.commit()
        db.refresh(user)
    except Exception:
        db.rollback()
        logger.exception("Failed to create user")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not create account.",
        )

    otp = issue_code(db, user, VERIFY)

    try:
        email_service.send_verification_email(email, otp)
    except Exception:
        logger.exception("Verification email delivery failed")
        if created:
            db.delete(user)
            db.commit()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Verification email could not be sent. Please try again later.",
        )

    log_event(
        db,
        "Signed up",
        user_id=user.id,
        actor=user.name,
        detail="Society Head (waiting for approval)" if user.role == "head" else "End User",
        ip=ip,
    )
    return {**SIGNUP_SENT, "email": email}


@router.post("/verify-email", dependencies=[Depends(per_ip("verify", 20, 600))])
def verify_email(payload: VerifyEmailRequest, request: Request, db: Session = Depends(get_db)):
    email = normal_email(payload.email)
    user = find_user(db, email)

    if not user:
        raise bad_code()

    if user.email_verified:
        return {"message": "Email is already verified.", "email_verified": True}

    consume_code(db, user, VERIFY, payload.otp)
    user.email_verified = True

    try:
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed to verify user email")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not verify email.",
        )

    log_event(db, "Verified email", user_id=user.id, actor=user.name, ip=client_ip(request))

    return {
        "message": "Email verified successfully.",
        "email_verified": True,
        "role": user.role,
        "head_approval_status": user.head_approval_status,
    }


@router.post(
    "/resend-code",
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(per_ip("resend", 30, 3600))],
)
def resend_code(payload: EmailRequest, db: Session = Depends(get_db)):
    email = normal_email(payload.email)
    email_quota(email)

    user = find_user(db, email)
    if user and not user.email_verified:
        otp = issue_code(db, user, VERIFY)
        send_or_503(email_service.send_verification_email, email, otp)

    return {
        "message": "If this email is waiting for verification, a new code has been sent.",
        "expires_in_seconds": CODE_MINUTES * 60,
    }


# ---------------------------------------------------------
# FORGOTTEN PASSWORD
# ---------------------------------------------------------

@router.post(
    "/forgot-password",
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(per_ip("forgot", 30, 3600))],
)
def forgot_password(payload: EmailRequest, request: Request, db: Session = Depends(get_db)):
    email = normal_email(payload.email)
    email_quota(email)

    user = find_user(db, email)
    if user and user.is_active:
        otp = issue_code(db, user, RESET)
        send_or_503(email_service.send_password_reset_email, email, otp)
        log_event(db, "Asked for password reset", user_id=user.id, actor=user.name,
                  ip=client_ip(request))

    return {
        "message": "If an account uses this email, a reset code has been sent to it.",
        "expires_in_seconds": CODE_MINUTES * 60,
    }


@router.post("/reset-password", dependencies=[Depends(per_ip("reset", 20, 600))])
def reset_password(payload: ResetPasswordRequest, request: Request,
                   db: Session = Depends(get_db)):
    email = normal_email(payload.email)
    user = find_user(db, email)

    if not user or not user.is_active:
        raise bad_code()

    consume_code(db, user, RESET, payload.otp)

    user.password_hash = hash_password(payload.new_password)
    user.failed_login_attempts = 0
    user.locked_until = None
    # The code reached this inbox, so the email is proven.
    user.email_verified = True
    revoke_all_sessions(db, user.id)
    db.commit()

    log_event(db, "Reset password", user_id=user.id, actor=user.name, detail="by email code",
              ip=client_ip(request))
    return {"message": "Password changed. You can log in now."}


# ---------------------------------------------------------
# LOGIN
# ---------------------------------------------------------

@router.post("/login", dependencies=[Depends(per_ip("login", 30, 300))])
def login(payload: LoginRequest, request: Request, response: Response,
          db: Session = Depends(get_db)):
    email = normal_email(payload.email)
    ip = client_ip(request)
    user = find_user(db, email)

    invalid_credentials = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid email or password.",
        headers={"WWW-Authenticate": "Bearer"},
    )

    if not user:
        waste_password_check(payload.password)
        raise invalid_credentials

    now = utcnow()

    # Check whether the account is temporarily locked.
    if user.locked_until:
        if aware(user.locked_until) > now:
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail="Account temporarily locked. Please try again later.",
            )
        user.locked_until = None
        user.failed_login_attempts = 0

    if not verify_password(payload.password, user.password_hash):
        user.failed_login_attempts += 1

        if user.failed_login_attempts >= MAX_LOGIN_ATTEMPTS:
            user.locked_until = now + timedelta(minutes=LOCK_MINUTES)
            user.failed_login_attempts = 0
            db.commit()
            log_event(db, "Account locked", user_id=user.id, actor=email,
                      detail=f"{MAX_LOGIN_ATTEMPTS} wrong passwords", ip=ip)
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail=f"Too many incorrect attempts. Account locked for {LOCK_MINUTES} minutes.",
            )

        db.commit()
        raise invalid_credentials

    block = login_block(user)
    if block:
        raise block

    user.failed_login_attempts = 0
    user.locked_until = None
    db.commit()

    log_event(db, "Logged in", user_id=user.id, actor=user.name, detail="password", ip=ip)
    return {"message": "Login successful.", **start_session(db, user, response)}


@router.post("/google", dependencies=[Depends(per_ip("google", 20, 300))])
def google_login(payload: GoogleLoginRequest, request: Request, response: Response,
                 db: Session = Depends(get_db)):
    """Log in with Google; a new email gets an End User account (already verified)."""
    if not settings.GOOGLE_CLIENT_ID:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            "Google sign-in is not available.")

    try:
        claims = google_auth.verify_google_credential(payload.credential)
    except ValueError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED,
                            "Google sign-in failed. Please try again.")

    email = normal_email(claims["email"])
    ip = client_ip(request)
    user = find_user(db, email)

    if not user:
        user = User(
            name=(claims.get("name") or email.split("@")[0])[:120],
            email=email,
            password_hash=NO_PASSWORD,
            role="user",
            email_verified=True,
            head_approval_status="not_required",
            is_active=True,
            failed_login_attempts=0,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        log_event(db, "Signed up", user_id=user.id, actor=user.name,
                  detail="End User (Google)", ip=ip)

    elif not user.email_verified:
        # Someone signed up with this email but never proved it. Google has
        # proved it belongs to this person, so the earlier details are dropped:
        # the password chosen then would otherwise open the account.
        user.password_hash = NO_PASSWORD
        user.role = "user"
        user.head_approval_status = "not_required"
        user.email_verified = True
        db.query(EmailOTP).filter(EmailOTP.user_id == user.id).delete(
            synchronize_session=False)
        db.commit()

    block = login_block(user)
    if block:
        raise block

    log_event(db, "Logged in", user_id=user.id, actor=user.name, detail="Google", ip=ip)
    return {"message": "Login successful.", **start_session(db, user, response)}


# ---------------------------------------------------------
# SESSION: REFRESH, LOG OUT, CURRENT USER
# ---------------------------------------------------------

def refresh_failed(detail: str) -> JSONResponse:
    answer = JSONResponse(status_code=status.HTTP_401_UNAUTHORIZED, content={"detail": detail})
    clear_refresh_cookie(answer)
    return answer


@router.post("/refresh", dependencies=[Depends(per_ip("refresh", 60, 300))])
def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    """New access token from the refresh cookie; the refresh token is replaced too."""
    token = request.cookies.get(REFRESH_COOKIE)
    if not token:
        return refresh_failed("Not signed in.")

    record = (
        db.query(RefreshToken)
        .filter(RefreshToken.token_hash == hash_refresh_token(token))
        .first()
    )
    if not record:
        return refresh_failed("Session ended. Please log in again.")

    now = utcnow()

    if record.revoked_at and not record.rotated:
        # Ended by log out, a password change or an administrator.
        return refresh_failed("Session ended. Please log in again.")

    if record.revoked_at:
        if (now - aware(record.revoked_at)).total_seconds() > REFRESH_GRACE_SECONDS:
            # An old token came back: it was copied. End every session of this user.
            revoke_all_sessions(db, record.user_id)
            db.commit()
            log_event(db, "Sessions ended", user_id=record.user_id, actor="system",
                      detail="an old refresh token was used again", ip=client_ip(request))
            return refresh_failed("Session ended. Please log in again.")
        # Another tab has just refreshed with this token; the browser already
        # has the new cookie, so the page simply tries again.
        return JSONResponse(status_code=status.HTTP_409_CONFLICT,
                            content={"detail": "Session was just refreshed. Try again."})

    if aware(record.expires_at) <= now:
        return refresh_failed("Session expired. Please log in again.")

    user = db.get(User, record.user_id)
    if not user or login_block(user):
        record.revoked_at = now
        db.commit()
        return refresh_failed("Session ended. Please log in again.")

    record.revoked_at = now
    record.rotated = True
    db.commit()
    return start_session(db, user, response)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, db: Session = Depends(get_db)):
    token = request.cookies.get(REFRESH_COOKIE)
    if token:
        record = (
            db.query(RefreshToken)
            .filter(RefreshToken.token_hash == hash_refresh_token(token))
            .first()
        )
        if record and not record.revoked_at:
            record.revoked_at = utcnow()
            db.commit()
            user = db.get(User, record.user_id)
            log_event(db, "Logged out", user_id=record.user_id,
                      actor=user.name if user else "", ip=client_ip(request))

    answer = Response(status_code=status.HTTP_204_NO_CONTENT)
    clear_refresh_cookie(answer)
    return answer


@router.get("/me")
def me(current_user: User = Depends(get_current_user)):
    return public_user(current_user)
