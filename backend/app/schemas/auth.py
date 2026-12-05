"""Request bodies of the authentication and administrator routes."""

from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator


def _password_rule(value: str) -> str:
    """Same rule as the site: 8+ characters with letters and a number."""
    if not any(c.isalpha() for c in value) or not any(c.isdigit() for c in value):
        raise ValueError("Use letters and at least one number.")
    return value


class SignupRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    role: Literal["user", "head"] = "user"

    _check_password = field_validator("password")(_password_rule)


class VerifyEmailRequest(BaseModel):
    email: EmailStr
    otp: str = Field(pattern=r"^\d{6}$")


class EmailRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    email: EmailStr
    otp: str = Field(pattern=r"^\d{6}$")
    new_password: str = Field(min_length=8, max_length=128)

    _check_password = field_validator("new_password")(_password_rule)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class GoogleLoginRequest(BaseModel):
    # The ID token Google Identity Services gives the page.
    credential: str = Field(min_length=20, max_length=4096)


# ---- administrator ----

class AdminCreateUser(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    role: Literal["user", "head", "admin"] = "user"

    _check_password = field_validator("password")(_password_rule)


class AdminUpdateUser(BaseModel):
    role: Literal["user", "head", "admin"] | None = None
    is_active: bool | None = None
    head_approval_status: Literal["pending", "approved", "rejected"] | None = None


class AdminSetPassword(BaseModel):
    password: str = Field(min_length=8, max_length=128)

    _check_password = field_validator("password")(_password_rule)
