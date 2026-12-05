"""Administrator routes: only for admins; approve, disable, role, password, add, remove, log."""

from conftest import PASSWORD, bearer, login, use_cookie

from app.core.sessions import REFRESH_COOKIE


def admin_headers(client, make_user):
    make_user("admin@example.com", "admin", name="Boss")
    return bearer(login(client, "admin@example.com"))


def test_only_admins(client, make_user):
    make_user("u@example.com")
    h = bearer(login(client, "u@example.com"))
    assert client.get("/admin/users", headers=h).status_code == 403
    assert client.get("/admin/users").status_code == 401


def test_list_users_with_status_and_last_login(client, make_user):
    h = admin_headers(client, make_user)
    make_user("head@example.com", "head", approval="pending")
    make_user("new@example.com", verified=False)
    users = {u["email"]: u for u in client.get("/admin/users", headers=h).json()}
    assert users["head@example.com"]["status"] == "Pending"
    assert users["new@example.com"]["status"] == "Unverified"
    assert users["admin@example.com"]["lastLogin"]


def test_approve_head(client, make_user):
    h = admin_headers(client, make_user)
    head = make_user("head@example.com", "head", approval="pending")
    assert login(client, "head@example.com").status_code == 403
    r = client.patch(f"/admin/users/{head.id}", headers=h,
                     json={"head_approval_status": "approved"})
    assert r.status_code == 200 and r.json()["status"] == "Active"
    assert login(client, "head@example.com").status_code == 200


def test_disable_ends_sessions(client, make_user):
    h = admin_headers(client, make_user)
    u = make_user("u@example.com")
    r = login(client, "u@example.com")
    user_cookie = r.cookies[REFRESH_COOKIE]
    user_h = bearer(r)

    client.patch(f"/admin/users/{u.id}", headers=h, json={"is_active": False})
    # the access token is refused at once (checked on every request) ...
    assert client.get("/auth/me", headers=user_h).status_code == 403
    # ... and the refresh token no longer works
    use_cookie(client, user_cookie)
    assert client.post("/auth/refresh").status_code == 401


def test_change_role(client, make_user):
    h = admin_headers(client, make_user)
    u = make_user("u@example.com")
    r = client.patch(f"/admin/users/{u.id}", headers=h, json={"role": "head"})
    assert r.json()["role"] == "head" and r.json()["status"] == "Active"


def test_cannot_change_self(client, make_user):
    h = admin_headers(client, make_user)
    me = client.get("/auth/me", headers=h).json()
    r = client.patch(f"/admin/users/{me['id']}", headers=h, json={"is_active": False})
    assert r.status_code == 400
    assert client.delete(f"/admin/users/{me['id']}", headers=h).status_code == 400


def test_add_user_and_temporary_password(client, make_user):
    h = admin_headers(client, make_user)
    r = client.post("/admin/users", headers=h, json={
        "name": "Sana", "email": "sana@example.com", "password": "TempPass1", "role": "head",
    })
    assert r.status_code == 201
    uid = r.json()["id"]
    # made by an admin: verified and approved
    assert login(client, "sana@example.com", "TempPass1").status_code == 200
    r = client.post(f"/admin/users/{uid}/password", headers=h, json={"password": "Fresh2027"})
    assert r.status_code == 200
    assert login(client, "sana@example.com", "TempPass1").status_code == 401
    assert login(client, "sana@example.com", "Fresh2027").status_code == 200
    # duplicate email
    r = client.post("/admin/users", headers=h, json={
        "name": "Sana", "email": "sana@example.com", "password": "TempPass1", "role": "user",
    })
    assert r.status_code == 409


def test_remove_user_and_activity_log(client, make_user):
    h = admin_headers(client, make_user)
    u = make_user("u@example.com", name="Gone")
    assert client.delete(f"/admin/users/{u.id}", headers=h).status_code == 204
    assert login(client, "u@example.com").status_code == 401
    events = client.get("/admin/auth-events", headers=h).json()
    actions = [e["action"] for e in events]
    assert actions[0] == "Removed user" and "Gone" in events[0]["detail"]
    assert "Logged in" in actions
    assert all(PASSWORD not in e["detail"] for e in events)
