# Ambitions ERP

API-first ERP for Ambitions Metal Products LLC, a security fencing manufacturer in Dubai.
The monorepo contains the existing React frontend and a Django 5.2 LTS / Django REST Framework
backend using PostgreSQL. A React Native client is planned. Business rules belong in the backend;
authentication is connected to the backend; business modules still use demo data until their APIs are implemented.

## Repository layout

```text
backend/
  manage.py
  pyproject.toml
  requirements/{base,dev,prod}.txt
  .env.example
  config/
    settings/{base,dev,test,prod}.py
    urls.py, asgi.py, wsgi.py
  apps/
    core/          # timestamps, pagination, errors, health
    accounts/      # custom user, admin, initial migration
    catalog/       # item and material masters
    inventory/     # stock and reservations
    purchase/      # procurement
    sales/         # CRM, sales and dispatch
    production/    # manufacturing
frontend/          # existing React/Vite app, moved without source changes
.github/           # backend CI, ownership, PR template
AGENTS.md          # module ownership and team coding rules
```

Business modules retain their scaffolds. Accounts implements email login, mandatory MFA, data-driven RBAC, device sessions, invitations and password recovery. Core provides immutable security audit records and shared permission helpers. No business transaction APIs have been added.

## Frontend

Use Node.js 20.19+ or 22.12+ and npm. From the repository root:

```sh
cd frontend
npm ci
npm run dev
```

Open the URL printed by Vite (normally `http://localhost:5173`). Check with `npm run check`,
`npm test`, and `npm run build`. Build output is now `frontend/dist/`; the existing hosting
metadata points to that directory. In PowerShell, use `npm.cmd` if script execution is disabled.
The frontend uses the real authentication API through Vite's `/api` proxy to `127.0.0.1:8000`. Dashboard and business data remain mocked.

## Backend local setup (without Docker)

Install Python 3.12 and PostgreSQL 16. Ensure the PostgreSQL server is running and `psql` is on
your PATH. In Windows, add `C:\Program Files\PostgreSQL\16\bin` to PATH if needed.

Connect as the PostgreSQL administrator:

```sh
psql -h localhost -U postgres -d postgres
```

Run these exact SQL commands on a fresh local installation:

```sql
CREATE USER ambitions WITH PASSWORD 'ambitions' CREATEDB;
CREATE DATABASE ambitions_erp OWNER ambitions;
\q
```

`CREATEDB` lets pytest-django create its separate `test_ambitions_erp` database. These credentials
and this privilege are for local development only; use separate production credentials.

From the repository root, on macOS/Linux:

```sh
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements/dev.txt
cp .env.example .env
```

Or in Windows PowerShell:

```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements/dev.txt
Copy-Item .env.example .env
```

Set `DJANGO_SECRET_KEY` in `backend/.env` to a unique random value. Generate one with:

```sh
python -c "import secrets; print(secrets.token_urlsafe(50))"
```

Generate independent `DJANGO_SECRET_KEY` and `JWT_SIGNING_KEY` values with the command above.
Generate `MFA_ENCRYPTION_KEY` with:

```sh
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Set these values in `backend/.env`, and adjust `DATABASE_URL`. Then run from `backend/`:

```sh
python manage.py check
python manage.py migrate
python manage.py createcachetable
python manage.py create_super_admin --email you@your-company.com --full-name "Your Name"
python manage.py runserver
```

Open [API docs](http://localhost:8000/api/docs/),
[the OpenAPI schema](http://localhost:8000/api/schema/),
[health](http://localhost:8000/api/v1/health/), or
[Django admin](http://localhost:8000/admin/).
The public health endpoint returns `status: "ok"` and an ISO timestamp with Dubai's `+04:00` offset.

The settings read `backend/.env`, with existing process variables taking precedence. Management,
WSGI and ASGI entry points default to `config.settings.dev`. Select production explicitly using
the process environment (`DJANGO_SETTINGS_MODULE=config.settings.prod`) or Django's `--settings`
option; a value in `.env` alone does not change an entry point's already selected settings module.
Production requires a secret, PostgreSQL URL and explicit `ALLOWED_HOSTS`, enables HTTPS redirects,
HSTS and secure cookies, and must be served over HTTPS. Gunicorn is in `requirements/prod.txt`.

## Authentication and security

Visit `http://localhost:5173/login` after starting both servers. There is no public sign-up and no default administrator or sample credentials. `create_super_admin` prompts twice for a password, validates it, assigns the system role and records the assignment. Ordinary Django `createsuperuser` does not assign ERP permissions.

The first sign-in requires an authenticator app. Scan the QR, confirm the code, save the ten one-time backup codes and continue to the dashboard. Subsequent logins accept a TOTP or backup code. Access tokens live only in browser memory; rotating refresh tokens live in an HTTP-only, SameSite=Strict cookie scoped to `/api/v1/auth/`. Refresh/logout require CSRF. Open **Security** in the avatar menu to change your password, replace backup codes or revoke sessions. Five failed attempts lock an email identity for fifteen minutes; sessions expire after thirty idle minutes. Logout synchronizes across tabs.

Development defaults to console email for reset links and invitations. Keep `MFA_REQUIRED_FOR_SUPER_ADMIN=true`; disabling it is permitted only with development settings. HTTP localhost uses `AUTH_COOKIE_SECURE=false`; production forces secure cookies and refuses disabled MFA. Protect the encryption key and signing key separately from Django's secret. Rotating the encryption key requires a device re-enrollment plan.

Production must serve the frontend and `/api` on the same origin (reverse proxy), preserve the original Origin/Host, use HTTPS and route public frontend paths back to `index.html`. Configure `FRONTEND_URL`, `CSRF_TRUSTED_ORIGINS`, SMTP and allowed hosts explicitly. The admin site is disabled unless `ENABLE_DJANGO_ADMIN=true`. Trust forwarded IPs only behind a controlled proxy with the correct `TRUSTED_PROXY_COUNT`. Run `python manage.py createcachetable` before serving requests; this database cache is shared across workers. Schedule `python manage.py flushexpiredtokens` daily for token cleanup.

Migration `accounts/0002` replaces username login with unique, case-insensitive email login. Back up existing databases and resolve blank/duplicate emails before migrating. Disposable local scaffold databases may need a reset or `migrate accounts zero` before recreating users; do not run either on a populated database without a reviewed recovery plan. Existing Django admin users need an ERP role assignment to use ERP APIs.

Declare permission codes in each app's `permissions.py`; `post_migrate` and `python manage.py sync_permissions` synchronize them. The Super Admin system role receives all active permissions. Future roles are database records with permission links and a `requires_mfa` policy. Never authorize by role name. Shared changes still require all three developers' PR approval.

## Shared core building blocks

Business models inherit `apps.core.models.BaseModel`. Its default manager includes inactive records;
use `.active()` or `.inactive()` explicitly. `save(user=user)` records the actor and initializes version
1; subsequent saves increment the version. The original `TimeStampedModel` remains available and the
existing audit log is unchanged.

Use `BaseModelSerializer` with explicit `Meta.fields` and `BaseModelViewSet` with a `permission_map`.
Audit fields are always returned and cannot be assigned by the client. `version` is returned in responses
and accepted as the required concurrency precondition for updates, including PATCH; it is not a field
clients can overwrite. Missing versions return 400 and stale versions return the standard 409
`version_conflict` envelope with `details.current_version`. Creation starts at version 1.

DELETE is a deactivation, requires `?version=n`, and returns the updated record with HTTP 200. Explicit
`POST {id}/activate/` and `POST {id}/deactivate/` accept `{version}`. Lists default to active records;
`?is_active=false` and `?is_active=all` expose the other selections. Existing pagination, search and
ordering remain available. `BaseModelAdmin` records the actor and makes audit fields read-only.

Use `versioned_update(model_or_instance, pk, expected_version=..., changes=..., user=...)` to lock and
re-read a row before updating it. For document references use `next_number("WO")`, e.g. `WO-2026-0001`.
Prefixes are declared in `apps/core/numbering.py`; the counter is scoped to prefix and Dubai calendar
year. Call it **inside the transaction that saves the document**, so a failed save rolls the allocation
back. `DocumentSequence` is read-only in admin. This foundation does not add business document APIs.

## Development seed data

From `backend/`, after migrations:

```sh
python manage.py seed_dev --list
python manage.py seed_dev
python manage.py seed_dev --only core,production
```

`seed_dev` requires `DEBUG=True` or an explicit `SEED_DEV_ALLOWED=True` setting. Each discovered local
app's `seed.py` runs in its own transaction, in `ORDER` order, with a deterministic `random.Random(42)`
context and the development administrator. The summary reports created/updated counts. Filtering with
`--only` does not implicitly run core: seed core first when another seed needs the development user.
`--list` performs discovery without writing data.

The core seed creates `admin@ambitions.local`, `planner@ambitions.local` and `store@ambitions.local`.
Only the administrator receives the existing Super Admin role. Set `DEV_SEED_PASSWORD` in `backend/.env`
for newly created users; if unset, a random password is printed once for that run's newly created users.
Existing passwords, MFA enrollment and role assignments are preserved. Running the command again does
not duplicate users. These are development accounts; MFA requirements still apply. Other app seeds are
placeholders for their owners to populate once business models exist.

## Backend checks

With the backend virtual environment active and PostgreSQL running, from `backend/`:

```sh
ruff check .
ruff format --check .
python manage.py check
python manage.py makemigrations --check --dry-run
python manage.py spectacular --validate --fail-on-warn --file schema.yml
pytest
pip-audit
```

The migration command above only checks drift. When adding models, generate migrations only for
your own app: `python manage.py makemigrations <your_app>`. Do not change merged migrations.
Tests use `config.settings.test`, fast password hashing, and PostgreSQL from `DATABASE_URL`.
The CI workflow runs the same checks on Python 3.12 with a PostgreSQL 16 service container.

From the repository root, with the same environment active:

```sh
pre-commit install
pre-commit run --all-files
```

Ruff uses `backend/pyproject.toml` in both CI and pre-commit. Whitespace hooks leave the moved
frontend files unchanged.

## Ownership and API conventions

See [AGENTS.md](AGENTS.md) for the ownership table and coding rules. Replace the placeholder handles
in `.github/CODEOWNERS` before enabling code-owner review. Shared changes require all three
developers to approve; GitHub CODEOWNERS alone permits any one listed owner to approve, so the
unanimous approval rule must also be enforced through the team's PR policy or review automation.

Cross-module writes go through public service functions; shared reads go through selectors.
API routes use `/api/v1/<module>/...`, DRF's `{count, next, previous, results}` pagination,
and `{"error": {"code": "...", "message": "...", "details": null}}` error envelopes.
Validation errors put field errors in `details`. All API endpoints need drf-spectacular documentation.
API access defaults to authenticated users. Public auth endpoints and health explicitly allow anonymous access. Use `HasPermission` with a declared permission for business endpoints; missing declarations deny access. Authorization never depends on Django superuser flags or role names.

## Planned

- Module business models, service functions and API endpoints, followed by frontend integration.
- Docker and deployment configuration (the CI PostgreSQL container is only a test service).
- Celery + Redis for background work.
- WeasyPrint for documents.
- SMTP delivery, Redis cache, CAPTCHA, SSO and additional roles.

## Catalog and sales integration

The master and item pages and quotations use authenticated Django APIs by default.
All real module requests share `frontend/src/shared/auth/api.ts` (in-memory Bearer token,
HttpOnly refresh cookie, CSRF and one refresh retry). Configure the Vite development proxy
with `frontend/.env.example`; explicitly enable `VITE_USE_MOCK_MASTERS=true` only for local mocks.
Development actor headers never grant access. Account creation remains invitation-only.

After migrations, run `python manage.py sync_permissions` and `python manage.py seed_dev`.
Development seeding delegates to each app's ordered `seed.py` and preserves existing data.
`seed_dev --only catalog,sales` seeds the incoming business fixtures without creating users.
`seed_dev` requires DEBUG or explicit SEED_DEV_ALLOWED. Configure DEV_SEED_PASSWORD privately;
never commit credentials. The separate `seed_masters` management command has been removed.

Follow-up PRs:
- Catalog and sales owners adopt BaseModel, audit fields, soft deletion and mandatory version
  preconditions consistently, using new app-scoped migrations. Incoming schemas are preserved here.
- Sales replaces its local DocumentSequence allocator with core.services.next_number and migrates
  historical string user references to authenticated user relations without rewriting old migrations.
- Shri reviews and takes over catalog masters, items, UOM conversions and the public service contracts.
- Sales implements persistent order/dispatch/inventory APIs: these frontend flows still use existing
  mocks, including when quoting against the real backend. Opening an order page does not imply persistence.
- Module owners replace legacy seed-id adapters with API master lookups in remaining mock modules.

Shared merge changes still require a PR approved by all three developers.


## Sales and inventory integration branch

`integration/sales-inventory` starts from `origin/vedant` and includes
`origin/vrishabh-dev`, `origin/shri` (already in the base),
`origin/inventory/stock-foundation` and `origin/inventory/service-stubs`.

Enquiries and enquiry-source masters use the authenticated permission system;
run `python manage.py migrate` and `python manage.py sync_permissions` in the
intended development database, then `python manage.py seed_dev` for local fixtures.
Enquiry permissions are `sales.enquiry.view/add/change/delete`; they are separate
from quotation permissions. Salesperson pickers use actual active accounts.

The existing Sales order and dispatch demo now uses Inventory's single stock
service. Reservations reduce the same availability shown in Inventory, order
cancellation releases them, and loading a dispatch posts stock movements and
consumes its reservations. A multi-line dispatch either posts all stock lines or
none. Sales reservations appear on the Stock Locks page and item drawer. Catalog
items join by exact code; similar products remain distinct. Base-unit conversion
comes from catalog lookup metadata; unknown conversions are rejected and new
stocked items start at zero. The previous Sales opening balances are Inventory
fixtures rather than a second stock store.

This connection remains a frontend demo: Sales orders, dispatches and Inventory
stock are process-local browser state. The incoming backend Inventory services
are explicitly non-persistent stubs, not an operational stock ledger. Enquiries,
customers and quotations persist through Django. Durable sales-order conversion,
warehouse-specific dispatch allocation, and server-side stock posting remain
follow-up work. Do not treat the stub's fixed availability as physical stock.

The integration lives in a separate worktree so existing uncommitted production
work is preserved. Shared changes require the three developers' PR approvals
before merging back into `vedant`.
