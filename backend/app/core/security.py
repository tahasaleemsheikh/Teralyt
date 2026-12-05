"""Password hashing, emailed codes, access tokens (JWT) and refresh tokens."""

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone

import jwt
from pwdlib import PasswordHash

from app.core.config import settings


password_hash = PasswordHash.recommended()

# Stored instead of a hash for accounts made with Google sign-in: no password
# can match it. The user can set one with "Forgot password".
NO_PASSWORD = "!no-password"


def hash_password(password: str) -> str:
    return password_hash.hash(password)


def verify_password(password: str, hashed_password: str) -> bool:
    if not hashed_password or hashed_password.startswith("!"):
        return False
    try:
        return password_hash.verify(password, hashed_password)
    except Exception:
        return False


# Run on unknown emails too, so a log in takes as long whether or not the
# account exists (no timing hint about which emails are registered).
_DUMMY_HASH = hash_password(secrets.token_urlsafe(16))


def waste_password_check(password: str) -> None:
    verify_password(password, _DUMMY_HASH)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def aware(value: datetime | None) -> datetime | None:
    """Database timestamps as UTC-aware datetimes (some drivers return naive ones)."""
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


# ---- emailed 6-digit codes ----

def generate_email_otp() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_otp(otp: str, user_id: int, purpose: str) -> str:
    message = f"{user_id}:{purpose}:{otp}".encode("utf-8")

    return hmac.new(
        settings.OTP_PEPPER.encode("utf-8"),
        message,
        hashlib.sha256,
    ).hexdigest()


def verify_otp(otp: str, user_id: int, purpose: str, stored_hash: str) -> bool:
    return hmac.compare_digest(hash_otp(otp, user_id, purpose), stored_hash)


def hash_email_otp(otp: str, user_id: int) -> str:
    return hash_otp(otp, user_id, "email_verification")


def verify_email_otp(otp: str, user_id: int, stored_hash: str) -> bool:
    return verify_otp(otp, user_id, "email_verification", stored_hash)


# ---- tokens ----

def create_access_token(user_id: int, role: str) -> str:
    now = utcnow()

    payload = {
        "sub": str(user_id),
        "role": role,
        "type": "access",
        "iat": now,
        "exp": now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
    }

    return jwt.encode(
        payload,
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )


def new_refresh_token() -> tuple[str, str]:
    """A new random refresh token and the SHA-256 hash that is stored."""
    token = secrets.token_urlsafe(32)
    return token, hash_refresh_token(token)


def hash_refresh_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
