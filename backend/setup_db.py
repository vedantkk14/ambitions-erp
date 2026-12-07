"""One-step local setup: create the database in DATABASE_URL, migrate and load starter data.

Usage (from backend/):  .venv\\Scripts\\python setup_db.py
"""

import subprocess
import sys
from pathlib import Path

import environ
import psycopg
from psycopg import sql

BASE = Path(__file__).resolve().parent


def main() -> int:
    environ.Env.read_env(BASE / ".env")
    db = environ.Env().db("DATABASE_URL")
    if db["PASSWORD"] == "PUT_YOUR_PASSWORD_HERE":
        print("Edit backend/.env first: put your PostgreSQL password in DATABASE_URL.")
        return 1
    try:
        with psycopg.connect(
            dbname="postgres",
            host=db["HOST"],
            port=db["PORT"] or 5432,
            user=db["USER"],
            password=db["PASSWORD"],
            autocommit=True,
        ) as conn:
            found = conn.execute("select 1 from pg_database where datname=%s", [db["NAME"]])
            if not found.fetchone():
                conn.execute(sql.SQL("create database {}").format(sql.Identifier(db["NAME"])))
                print(f"Created database {db['NAME']}")
    except psycopg.OperationalError as exc:
        print(f"Could not connect to PostgreSQL: {exc}")
        return 1
    for command in ("migrate", "createcachetable", "seed_dev"):
        code = subprocess.call([sys.executable, str(BASE / "manage.py"), command], cwd=BASE)
        if code:
            return code
    print("Done. Start the API with: .venv\\Scripts\\python manage.py runserver")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
