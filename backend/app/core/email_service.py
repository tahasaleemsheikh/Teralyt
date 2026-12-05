"""Emails sent by the authentication routes (SMTP settings in backend/.env)."""

import logging
import smtplib
import ssl
from email.message import EmailMessage

from app.core.config import settings

logger = logging.getLogger("uvicorn.error")


def send_email(to_email: str, subject: str, body: str) -> None:
    if settings.EMAIL_CONSOLE:
        logger.warning("EMAIL to %s | %s | %s", to_email, subject, body.replace("\n", " "))
        return

    if not settings.SMTP_HOST or not settings.SMTP_FROM_EMAIL:
        raise RuntimeError("SMTP email settings are not configured.")

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = f"{settings.SMTP_FROM_NAME} <{settings.SMTP_FROM_EMAIL}>"
    message["To"] = to_email
    message.set_content(body)

    tls_context = ssl.create_default_context()

    if settings.SMTP_USE_SSL:
        smtp_connection = smtplib.SMTP_SSL(
            settings.SMTP_HOST,
            settings.SMTP_PORT,
            context=tls_context,
            timeout=30,
        )
    else:
        smtp_connection = smtplib.SMTP(
            settings.SMTP_HOST,
            settings.SMTP_PORT,
            timeout=30,
        )

    with smtp_connection as server:
        if not settings.SMTP_USE_SSL:
            server.starttls(context=tls_context)

        if settings.SMTP_USERNAME and settings.SMTP_PASSWORD:
            server.login(settings.SMTP_USERNAME, settings.SMTP_PASSWORD)

        server.send_message(message)


def send_verification_email(to_email: str, otp: str) -> None:
    send_email(
        to_email,
        "Verify your Teralyt email",
        f"Your Teralyt email verification code is: {otp}\n\n"
        "This code expires in 10 minutes.\n"
        "If you did not create a Teralyt account, ignore this email.",
    )


def send_password_reset_email(to_email: str, otp: str) -> None:
    send_email(
        to_email,
        "Reset your Teralyt password",
        f"Your Teralyt password reset code is: {otp}\n\n"
        "This code expires in 10 minutes.\n"
        "If you did not ask to reset your password, ignore this email: "
        "your password stays the same.",
    )


def send_account_exists_email(to_email: str) -> None:
    send_email(
        to_email,
        "Your Teralyt account",
        "Someone tried to create a Teralyt account with this email address, "
        "but you already have one.\n\n"
        "If it was you, log in instead, or use \"Forgot password?\" on the log in page.\n"
        "If it was not you, you can ignore this email.",
    )
