"""Backend settings, read from environment variables or backend/.env (never committed)."""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # PostgreSQL connection.
    DB_HOST: str = "localhost"
    DB_PORT: int = 5432
    DB_NAME: str = "teralyt_db"
    DB_USER: str = "postgres"
    DB_PASSWORD: str = ""
    # Full SQLAlchemy URL instead of the DB_* parts, e.g. sqlite:///./dev.db
    # for a quick local run without PostgreSQL.
    DATABASE_URL: str = ""

    # Secret mixed into the hash of every emailed code.
    OTP_PEPPER: str

    # SMTP configuration for sending verification and password reset emails.
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = ""
    SMTP_FROM_NAME: str = "Teralyt"
    SMTP_USE_SSL: bool = False
    # Development only: print emails (with their codes) to the server log
    # instead of sending them. Never switch on in production.
    EMAIL_CONSOLE: bool = False

    # JWT access tokens (short) and refresh tokens (httpOnly cookie, longer).
    JWT_SECRET_KEY: str
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # Refresh cookie. Local work (site and API both on localhost): lax / false.
    # Site on github.io and API on another domain: none / true (needs https).
    COOKIE_SAMESITE: str = "lax"
    COOKIE_SECURE: bool = False

    # Google sign-in: the OAuth web client ID (empty switches Google sign-in off).
    GOOGLE_CLIENT_ID: str = ""

    # Sites allowed to call the API (comma separated).
    CORS_ORIGINS: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        "https://tahasaleemsheikh.github.io"
    )

    # Behind a reverse proxy (Render, Railway, nginx): take the client IP
    # from X-Forwarded-For for the rate limits.
    TRUST_PROXY: bool = False

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]


settings = Settings()
