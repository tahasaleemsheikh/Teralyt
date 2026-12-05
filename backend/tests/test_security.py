from app.core.security import (
    NO_PASSWORD,
    generate_email_otp,
    hash_email_otp,
    hash_otp,
    hash_password,
    verify_email_otp,
    verify_otp,
    verify_password,
)


def test_password_hash():
    password = "Example-Test-Password-123!"
    password_hash = hash_password(password)

    assert verify_password(password, password_hash)
    assert not verify_password("wrong-password", password_hash)


def test_no_password_never_matches():
    assert not verify_password("", NO_PASSWORD)
    assert not verify_password("!no-password", NO_PASSWORD)


def test_email_otp():
    otp = generate_email_otp()
    otp_hash = hash_email_otp(otp, user_id=1)

    assert len(otp) == 6
    assert verify_email_otp(otp, user_id=1, stored_hash=otp_hash)
    assert not verify_email_otp("000000" if otp != "000000" else "111111", 1, otp_hash)
    # bound to the user
    assert not verify_email_otp(otp, user_id=2, stored_hash=otp_hash)


def test_otp_bound_to_purpose():
    otp_hash = hash_otp("123456", 1, "password_reset")
    assert verify_otp("123456", 1, "password_reset", otp_hash)
    assert not verify_otp("123456", 1, "email_verification", otp_hash)
