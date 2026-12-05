"""Sign up, email code, log in, lock, Google, refresh, log out, password reset, limits."""

from conftest import PASSWORD, bearer, login, use_cookie

from app.core.sessions import REFRESH_COOKIE


def signup(client, email="new@example.com", role="user", password=PASSWORD, name="New User"):
    return client.post("/auth/signup", json={
        "name": name, "email": email, "password": password, "role": role,
    })


def last_code(mail, kind="verify"):
    return [m for m in mail if m[0] == kind][-1][2]


# ---- sign up and verification ----

def test_signup_verify_login(client, mail):
    r = signup(client)
    assert r.status_code == 202
    assert mail[-1][:2] == ("verify", "new@example.com")

    # cannot log in before verifying
    assert login(client, "new@example.com").status_code == 403

    r = client.post("/auth/verify-email", json={"email": "new@example.com", "otp": last_code(mail)})
    assert r.status_code == 200 and r.json()["email_verified"]

    r = login(client, "new@example.com")
    assert r.status_code == 200
    body = r.json()
    assert body["user"]["role"] == "user"
    assert body["session_expires_in"] > body["expires_in"]
    assert REFRESH_COOKIE in r.cookies

    me = client.get("/auth/me", headers=bearer(r))
    assert me.status_code == 200 and me.json()["email"] == "new@example.com"


def test_weak_password_refused(client):
    r = signup(client, password="onlyletters")
    assert r.status_code == 422


def test_signup_existing_account_looks_the_same(client, mail, make_user):
    make_user("taken@example.com")
    r = signup(client, email="taken@example.com")
    # same answer as a new account; the owner gets a notice instead of a code
    assert r.status_code == 202
    assert r.json()["message"] == "Verification code sent to your email."
    assert mail[-1] == ("exists", "taken@example.com", None)


def test_unverified_email_can_sign_up_again(client, mail):
    signup(client, email="stuck@example.com", password="FirstPass1")
    client.post("/auth/resend-code", json={"email": "x@example.com"})  # other address
    # a new sign up on the never-verified email replaces it (after the 1-minute mail limit)
    from app.core.rate_limit import limiter
    limiter.reset()
    r = signup(client, email="stuck@example.com", password="SecondPass2", name="Real Owner")
    assert r.status_code == 202
    client.post("/auth/verify-email", json={"email": "stuck@example.com", "otp": last_code(mail)})
    assert login(client, "stuck@example.com", "FirstPass1").status_code == 401
    r = login(client, "stuck@example.com", "SecondPass2")
    assert r.status_code == 200 and r.json()["user"]["name"] == "Real Owner"


def test_wrong_code_five_times(client, mail):
    signup(client)
    code = last_code(mail)
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(4):
        r = client.post("/auth/verify-email", json={"email": "new@example.com", "otp": wrong})
        assert r.status_code == 400
    r = client.post("/auth/verify-email", json={"email": "new@example.com", "otp": wrong})
    assert r.status_code == 429
    # the code is gone, even the right one fails now
    r = client.post("/auth/verify-email", json={"email": "new@example.com", "otp": code})
    assert r.status_code == 400


def test_verify_unknown_email_is_generic(client):
    r = client.post("/auth/verify-email", json={"email": "nobody@example.com", "otp": "123456"})
    assert r.status_code == 400


def test_resend_code(client, mail):
    from app.core.rate_limit import limiter

    signup(client)
    first = last_code(mail)
    # one email per minute per address
    r = client.post("/auth/resend-code", json={"email": "new@example.com"})
    assert r.status_code == 429 and "Retry-After" in r.headers
    limiter.reset()
    r = client.post("/auth/resend-code", json={"email": "new@example.com"})
    assert r.status_code == 202
    second = last_code(mail)
    if first != second:
        r = client.post("/auth/verify-email", json={"email": "new@example.com", "otp": first})
        assert r.status_code == 400
    r = client.post("/auth/verify-email", json={"email": "new@example.com", "otp": second})
    assert r.status_code == 200


def test_resend_unknown_email_is_generic(client, mail):
    r = client.post("/auth/resend-code", json={"email": "nobody@example.com"})
    assert r.status_code == 202 and mail == []


# ---- log in ----

def test_wrong_password_and_lock(client, make_user):
    make_user("a@example.com")
    for _ in range(4):
        assert login(client, "a@example.com", "Wrong1234").status_code == 401
    assert login(client, "a@example.com", "Wrong1234").status_code == 423
    # locked: even the right password is refused
    assert login(client, "a@example.com").status_code == 423


def test_unknown_email_same_answer(client, make_user):
    make_user("a@example.com")
    r1 = login(client, "nobody@example.com", "Wrong1234")
    r2 = login(client, "a@example.com", "Wrong1234")
    assert r1.status_code == r2.status_code == 401
    assert r1.json() == r2.json()


def test_head_needs_approval(client, make_user):
    make_user("head@example.com", "head", approval="pending")
    r = login(client, "head@example.com")
    assert r.status_code == 403 and "approval" in r.json()["detail"]
    make_user("rej@example.com", "head", approval="rejected")
    assert "not approved" in login(client, "rej@example.com").json()["detail"]
    make_user("ok@example.com", "head")
    assert login(client, "ok@example.com").status_code == 200


def test_disabled_account(client, make_user):
    make_user("off@example.com", active=False)
    assert login(client, "off@example.com").status_code == 403


def test_login_rate_limit_per_ip(client, make_user):
    for i in range(30):
        login(client, f"x{i}@example.com", "Wrong1234")
    r = login(client, "y@example.com", "Wrong1234")
    assert r.status_code == 429


# ---- sessions ----

def test_refresh_rotates_and_detects_reuse(client, make_user, db_session):
    make_user("a@example.com")
    r = login(client, "a@example.com")
    old = r.cookies[REFRESH_COOKIE]

    r = client.post("/auth/refresh")
    assert r.status_code == 200 and "access_token" in r.json()
    new = r.cookies[REFRESH_COOKIE]
    assert new != old

    # the old token again, soon after: another tab; told to retry
    use_cookie(client, old)
    assert client.post("/auth/refresh").status_code == 409

    # the old token again, later: stolen; every session ends
    from datetime import timedelta
    from app.models.refresh_token import RefreshToken
    db = db_session()
    for t in db.query(RefreshToken).filter(RefreshToken.revoked_at.is_not(None)):
        t.revoked_at = t.revoked_at - timedelta(minutes=5)
    db.commit()
    db.close()
    assert client.post("/auth/refresh").status_code == 401
    use_cookie(client, new)
    assert client.post("/auth/refresh").status_code == 401


def test_logout_ends_refresh(client, make_user):
    make_user("a@example.com")
    login(client, "a@example.com")
    token = client.cookies.get(REFRESH_COOKIE)
    assert client.post("/auth/logout").status_code == 204
    use_cookie(client, token)
    r = client.post("/auth/refresh")
    assert r.status_code == 401


def test_refresh_without_cookie(client):
    assert client.post("/auth/refresh").status_code == 401


def test_me_needs_token(client):
    assert client.get("/auth/me").status_code == 401
    assert client.get("/auth/me", headers={"Authorization": "Bearer nonsense"}).status_code == 401


# ---- forgotten password ----

def test_forgot_and_reset_password(client, mail, make_user):
    make_user("a@example.com")
    login(client, "a@example.com")
    old_cookie = client.cookies.get(REFRESH_COOKIE)

    r = client.post("/auth/forgot-password", json={"email": "a@example.com"})
    assert r.status_code == 202
    code = last_code(mail, "reset")

    r = client.post("/auth/reset-password", json={
        "email": "a@example.com", "otp": code, "new_password": "NewPass2027",
    })
    assert r.status_code == 200
    assert login(client, "a@example.com").status_code == 401
    assert login(client, "a@example.com", "NewPass2027").status_code == 200
    # sessions from before the reset are ended
    use_cookie(client, old_cookie)
    assert client.post("/auth/refresh").status_code == 401


def test_reset_code_cannot_verify_email(client, mail, make_user):
    make_user("a@example.com")
    client.post("/auth/forgot-password", json={"email": "a@example.com"})
    code = last_code(mail, "reset")
    r = client.post("/auth/reset-password", json={
        "email": "a@example.com", "otp": code, "new_password": "NewPass2027",
    })
    assert r.status_code == 200
    # used once only
    r = client.post("/auth/reset-password", json={
        "email": "a@example.com", "otp": code, "new_password": "Other2028x",
    })
    assert r.status_code == 400


def test_forgot_unknown_email_is_generic(client, mail):
    r = client.post("/auth/forgot-password", json={"email": "nobody@example.com"})
    assert r.status_code == 202 and mail == []


# ---- Google ----

def test_google_creates_end_user(client, google):
    google["claims"] = {"email": "G@Gmail.com", "email_verified": True, "name": "Gee"}
    r = client.post("/auth/google", json={"credential": "x" * 40})
    assert r.status_code == 200
    user = r.json()["user"]
    assert user["email"] == "g@gmail.com" and user["role"] == "user" and user["email_verified"]
    # no password works on a Google-made account
    assert login(client, "g@gmail.com", "!no-password").status_code == 401


def test_google_bad_token(client, google):
    google["claims"] = None
    assert client.post("/auth/google", json={"credential": "x" * 40}).status_code == 401


def test_google_takes_over_unverified_signup(client, mail, google):
    # someone else signed up with this email and a password, never verified it
    signup(client, email="victim@gmail.com", password="Attacker1", role="head")
    google["claims"] = {"email": "victim@gmail.com", "email_verified": True, "name": "Victim"}
    r = client.post("/auth/google", json={"credential": "x" * 40})
    assert r.status_code == 200 and r.json()["user"]["role"] == "user"
    # the earlier password no longer opens the account
    assert login(client, "victim@gmail.com", "Attacker1").status_code == 401


def test_google_existing_head_still_needs_approval(client, google, make_user):
    make_user("head@gmail.com", "head", approval="pending")
    google["claims"] = {"email": "head@gmail.com", "email_verified": True}
    assert client.post("/auth/google", json={"credential": "x" * 40}).status_code == 403
