"""Create the first System Administrator, or make an existing account one.

Administrators cannot sign up on the site. Run from backend/:

    python -m app.create_admin --email admin@example.com --name "System Admin"

The password is asked for (not typed on the command line, so it stays out of
the shell history).
"""

import argparse
import getpass
import sys

from app import models  # noqa: F401  (registers the tables)
from app.core.security import hash_password
from app.database import Base, SessionLocal, engine
from app.models.user import User


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--email", required=True)
    parser.add_argument("--name", default="System Admin")
    args = parser.parse_args()
    email = args.email.strip().lower()

    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == email).first()
        if user:
            answer = input(f"{email} exists ({user.role}). Make it an administrator? [y/N] ")
            if answer.strip().lower() != "y":
                return 1
        password = getpass.getpass("Password (8+ characters, letters and a number): ")
        if (len(password) < 8 or not any(c.isalpha() for c in password)
                or not any(c.isdigit() for c in password)):
            print("Password too weak: use 8+ characters with letters and a number.")
            return 1
        if getpass.getpass("Same password again: ") != password:
            print("The two passwords do not match.")
            return 1

        if not user:
            user = User(email=email, name=args.name.strip())
            db.add(user)
        user.password_hash = hash_password(password)
        user.role = "admin"
        user.head_approval_status = "not_required"
        user.email_verified = True
        user.is_active = True
        user.failed_login_attempts = 0
        user.locked_until = None
        db.commit()
        print(f"{email} is a System Administrator. Log in on the site with this email.")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
