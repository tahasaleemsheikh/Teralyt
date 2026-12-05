"""Request limits per client IP and per email address (sliding window, in memory).

Per-IP limits are generous because many people can share one IP address
(mobile networks, a university or office network); the strict limits are per
email address and per account (the five-try lock).

Enough for one server process. With several processes or servers the limits
would have to move to a shared store such as Redis.
"""

import time
from collections import defaultdict, deque
from threading import Lock

from fastapi import HTTPException, Request, status

from app.core.config import settings


class RateLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def hit(self, key: str, limit: int, window_s: int) -> int:
        """Count one request; return 0 if allowed, else seconds until the next one is."""
        now = time.monotonic()
        with self._lock:
            hits = self._hits[key]
            while hits and hits[0] <= now - window_s:
                hits.popleft()
            if len(hits) >= limit:
                return max(1, int(hits[0] + window_s - now) + 1)
            hits.append(now)
            return 0

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()


def client_ip(request: Request) -> str:
    if settings.TRUST_PROXY:
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def too_many(retry_after: int) -> HTTPException:
    minutes = (retry_after + 59) // 60
    wait = f"{retry_after} seconds" if retry_after < 120 else f"{minutes} minutes"
    return HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail=f"Too many requests. Please try again in {wait}.",
        headers={"Retry-After": str(retry_after)},
    )


def check(key: str, limit: int, window_s: int) -> None:
    retry_after = limiter.hit(key, limit, window_s)
    if retry_after:
        raise too_many(retry_after)


def per_ip(name: str, limit: int, window_s: int):
    """Route dependency: at most `limit` requests per `window_s` seconds from one IP."""

    def dependency(request: Request) -> None:
        check(f"{name}:ip:{client_ip(request)}", limit, window_s)

    return dependency
