# Ambitions ERP team rules

Stack: Django 5.2 LTS, DRF, PostgreSQL 16; React in frontend/, React Native later.
Business logic belongs in the backend. All business times use Asia/Dubai.

| Django app / path | Owner |
| --- | --- |
| sales | @SALES_DEV |
| catalog, inventory, purchase | @SHRI |
| production, accounts | @PROD_DEV |
| core, config, requirements, root files, .github | All three |

Replace placeholder handles in CODEOWNERS with the actual GitHub accounts.
Shared changes require a PR approved by all three developers.

1. Only edit apps you own. Shared folders need approval from all three via PR.
2. Cross-module writes ONLY through `<app>/services.py`; reads through `selectors.py`.
   ForeignKeys to another app's master models are allowed; direct writes to its tables are not.
3. Only generate migrations with `makemigrations <your_app>`.
   If migrations clash after pulling, delete your unmerged migration and regenerate it.
   Never edit a merged migration. CI's unscoped makemigrations command checks drift only.
4. Store money as integer minor units (fils) or Decimal(18,2), never float.
   Default currency is AED; VAT is 5%.
5. Datetimes must be timezone-aware, using Asia/Dubai.
6. API paths: `/api/v1/<module>/...`. Keep DRF pagination `{count,next,previous,results}`
   and the `{error:{code,message,details}}` envelope from core/exceptions.py.
   Document every endpoint with drf-spectacular.
7. Use core's `get_current_user(request)`, `has_permission(user, code)` and `HasPermission`.
8. Keep PRs small and merge daily. Branch names: `<module>/<short-desc>`.

Backend: `cd backend`; activate .venv; run `ruff check .`, `ruff format --check .`,
`python manage.py check`, `python manage.py makemigrations --check --dry-run`,
`python manage.py spectacular --validate --fail-on-warn --file schema.yml`, and `pytest`.
PostgreSQL is required via DATABASE_URL; do not add a SQLite fallback.
Frontend: `cd frontend`; run `npm ci`, `npm run build`, and `npm test`.

## Auth & permissions

Declare permission codes in your app's `permissions.py`; run `sync_permissions` after changes.
Use `has_permission` / `HasPermission`; protected business views must declare their permission.
Never authorize by `is_superuser` or role name. Never log passwords, tokens, OTPs or MFA secrets.
Access tokens stay in memory; refresh tokens stay in the HTTP-only auth cookie.

## Core building blocks

Business models inherit `core.models.BaseModel`; APIs use `BaseModelSerializer` and
`BaseModelViewSet` with explicit fields and permission maps. API updates require `version`;
never hard-delete business records: activate/deactivate them instead.
Do not use `queryset.update()` on BaseModel rows without bumping `version` with `F("version") + 1`.
Allocate document references only through `core.services.next_number`, inside the document's transaction.
Each app owns its idempotent `seed.py`; use `seed_dev --list` or `--only core,production`.


## Masters (TODO: team review)

Lookup/master tables (item types, UOMs, enquiry statuses, ...) subclass `core.models.LookupBase`
and are exposed with `core.viewsets.make_lookup_viewset` under `/api/v1/<module>/masters/<key>/`.
Add a new master by writing a model, a serializer and one registered viewset; do not copy code.

- Every FK to a master uses `on_delete=models.PROTECT`. Never CASCADE or SET_NULL.
- Write masters only through `core.services` (create/update/set_lookup_active/set_default/reorder/delete);
  other apps read them through `<app>/selectors.py`.
- Code is case-insensitive unique and locked once any record uses it. Exactly one default per master.
- System records (`is_system`) cannot be deleted or deactivated, nor change code (or `stage`).
- Never branch on a master's name in code: use `code`, or `stage` for enquiry statuses.
- Use `python manage.py seed_dev`; per-app `seed.py` delegates to idempotent module services.

Legacy catalog/sales models retain their incoming schema for this merge. Adoption of BaseModel,
soft deletion and shared numbering is a separate owner-reviewed PR.
