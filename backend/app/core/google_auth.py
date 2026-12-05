"""Check a Google sign-in ID token (Google Identity Services on the page)."""

from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from app.core.config import settings


def verify_google_credential(credential: str) -> dict:
    """Return the token's claims (email, name, sub, ...) or raise ValueError.

    Google's signature, the audience (our client ID), the issuer and the expiry
    are all checked by verify_oauth2_token.
    """
    if not settings.GOOGLE_CLIENT_ID:
        raise ValueError("Google sign-in is not configured.")

    claims = id_token.verify_oauth2_token(
        credential,
        google_requests.Request(),
        settings.GOOGLE_CLIENT_ID,
    )

    if not claims.get("email") or not claims.get("email_verified"):
        raise ValueError("Google did not confirm this email address.")

    return claims
