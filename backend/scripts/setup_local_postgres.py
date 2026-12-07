"""Configure the installed local PostgreSQL server without putting passwords in shell history."""

import getpass
import json
import os
import secrets
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote, urlsplit

import psycopg
from cryptography.fernet import Fernet
from psycopg import sql

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
STATUS = ROOT / ".cache" / "postgres-setup-status.json"
DATABASE = "ambitions_erp"
APP_USER = "ambitions_erp_app"


def report(state, **details):
    STATUS.parent.mkdir(exist_ok=True)
    STATUS.write_text(json.dumps({"state": state, **details}), encoding="utf-8")


def run_manage(*arguments):
    result = subprocess.run(
        [sys.executable, "manage.py", *arguments],
        cwd=BACKEND,
        env={**os.environ, "DJANGO_SETTINGS_MODULE": "config.settings.dev"},
        check=False,
    )
    if result.returncode:
        raise RuntimeError("Django setup did not finish. See the local terminal.")


def prompt_account(details):
    report("connected", **details)
    print("\nThe database is connected and its tables are ready.")
    email = input("Your Super Admin email (leave blank to create the account later): ").strip()
    if email:
        full_name = input("Your full name: ").strip()
        if not full_name:
            raise RuntimeError("A full name is required to create your account.")
        print("Choose at least 12 characters, avoiding common words or your name/email.")
        print("Enter the same password twice. Neither entry is displayed.")
        report("creating_account", **details)
        while True:
            try:
                run_manage("create_super_admin", "--email", email, "--full-name", full_name)
                details["accounts"] += 1
                break
            except RuntimeError:
                print("\nAccount was not created. Read the validation message above and retry.")
                print("Press Ctrl+C if you want to stop; the database remains connected.")
    report("ready", **details)
    print("\nSetup complete. Start Django and Vite, then open http://localhost:5173/login.")


def main():
    print("Ambitions ERP - connect your installed PostgreSQL")
    print("Passwords are entered here only. They are not displayed or sent to chat.")
    env_file = BACKEND / ".env"
    if env_file.exists():
        # Resume account setup without replacing configuration or changing database credentials.
        contents = env_file.read_text(encoding="utf-8")
        database_url = next(
            (
                line.partition("=")[2]
                for line in contents.splitlines()
                if line.startswith("DATABASE_URL=")
            ),
            "",
        )
        parsed = urlsplit(database_url)
        if (
            parsed.hostname not in {"127.0.0.1", "localhost"}
            or parsed.port != 5432
            or parsed.path != f"/{DATABASE}"
            or parsed.username != APP_USER
        ):
            raise RuntimeError("Existing configuration is different; it has not been changed.")
        os.environ["DATABASE_URL"] = database_url
        run_manage("check")
        with psycopg.connect(database_url, connect_timeout=5) as connection:
            with connection.cursor() as cursor:
                cursor.execute("SELECT count(*) FROM accounts_user")
                accounts = cursor.fetchone()[0]
                cursor.execute(
                    "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"
                )
                tables = cursor.fetchone()[0]
        prompt_account(
            {
                "host": parsed.hostname,
                "port": parsed.port,
                "database": DATABASE,
                "application_user": APP_USER,
                "tables": tables,
                "accounts": accounts,
            }
        )
        return
    port = 5432
    administrator = "postgres"
    print("Server: 127.0.0.1:5432 | PostgreSQL administrator: postgres")
    report("awaiting_password", host="127.0.0.1", port=port)
    password = getpass.getpass("PostgreSQL administrator password: ")
    application_password = secrets.token_urlsafe(48)
    report("connecting", host="127.0.0.1", port=port)
    with psycopg.connect(
        host="127.0.0.1",
        port=port,
        dbname="postgres",
        user=administrator,
        password=password,
        connect_timeout=5,
        autocommit=True,
    ) as connection:
        password = None
        with connection.cursor() as cursor:
            cursor.execute("SELECT version(), current_setting('data_directory')")
            version, data_directory = cursor.fetchone()
            cursor.execute("SELECT 1 FROM pg_database WHERE datname = %s", [DATABASE])
            if cursor.fetchone():
                raise RuntimeError(
                    "The application database already exists; it was left unchanged."
                )
            cursor.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", [APP_USER])
            if cursor.fetchone():
                raise RuntimeError("The application role already exists; it was left unchanged.")
            cursor.execute(
                sql.SQL(
                    "CREATE ROLE {} LOGIN CREATEDB NOSUPERUSER NOCREATEROLE "
                    "NOREPLICATION PASSWORD {}"
                ).format(sql.Identifier(APP_USER), sql.Literal(application_password))
            )
            cursor.execute(
                sql.SQL("CREATE DATABASE {} OWNER {} ENCODING 'UTF8'").format(
                    sql.Identifier(DATABASE), sql.Identifier(APP_USER)
                )
            )
    # Verify the restricted application's connection before saving it.
    with psycopg.connect(
        host="127.0.0.1",
        port=port,
        dbname=DATABASE,
        user=APP_USER,
        password=application_password,
        connect_timeout=5,
    ) as connection:
        with connection.cursor() as cursor:
            cursor.execute("SELECT current_database(), current_user")
            assert cursor.fetchone() == (DATABASE, APP_USER)
    database_url = (
        f"postgres://{APP_USER}:{quote(application_password, safe='')}@127.0.0.1:{port}/{DATABASE}"
    )
    values = {
        "DATABASE_URL": database_url,
        "DJANGO_SECRET_KEY": secrets.token_urlsafe(64),
        "JWT_SIGNING_KEY": secrets.token_urlsafe(64),
        "MFA_ENCRYPTION_KEY": Fernet.generate_key().decode(),
    }
    contents = (BACKEND / ".env.example").read_text(encoding="utf-8")
    lines = []
    for line in contents.splitlines():
        key, separator, _ = line.partition("=")
        lines.append(f"{key}={values[key]}" if separator and key in values else line)
    # Exclusive creation prevents an accidental overwrite if another process configures Django.
    with env_file.open("x", encoding="utf-8") as target:
        target.write("\n".join(lines) + "\n")
    for key in values:
        os.environ[key] = values[key]
    report("creating_tables", database=DATABASE, data_directory=data_directory)
    run_manage("migrate", "--noinput")
    run_manage("createcachetable")
    run_manage("sync_permissions")
    run_manage("check")
    with psycopg.connect(database_url, connect_timeout=5) as connection:
        with connection.cursor() as cursor:
            cursor.execute("SELECT count(*) FROM accounts_user")
            accounts = cursor.fetchone()[0]
            cursor.execute(
                "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"
            )
            tables = cursor.fetchone()[0]
    details = {
        "host": "127.0.0.1",
        "port": port,
        "database": DATABASE,
        "application_user": APP_USER,
        "data_directory": data_directory,
        "version": version.split(",")[0],
        "tables": tables,
        "accounts": accounts,
    }
    report("connected", **details)
    print(f"\nConnected: {DATABASE} on 127.0.0.1:{port}. Created {tables} tables.")
    print(f"PostgreSQL stores the database files in: {data_directory}")
    print("backend/.env now contains the dedicated application's connection and security keys.")
    print("The PostgreSQL administrator password was not saved.")
    prompt_account(details)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        report("interrupted")
        print("\nSetup interrupted. Existing databases have not been deleted.")
        sys.exit(1)
    except (OSError, psycopg.Error, RuntimeError, ValueError) as exc:
        # Do not print driver exception strings or connection URLs; they may contain credentials.
        reason = str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__
        report("failed", reason=reason)
        print(f"\nSetup could not finish: {reason}")
        print("No password has been printed. You can share this status message to troubleshoot.")
        sys.exit(1)
