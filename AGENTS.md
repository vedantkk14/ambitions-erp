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
7. Login/RBAC comes later. Use `get_current_user()` / `has_permission()` when added to core
   in the next task; never hard-code auth. Do not implement those helpers in this scaffold.
8. Keep PRs small and merge daily. Branch names: `<module>/<short-desc>`.

Backend: `cd backend`; activate .venv; run `ruff check .`, `ruff format --check .`,
`python manage.py check`, `python manage.py makemigrations --check --dry-run`,
`python manage.py spectacular --validate --fail-on-warn --file schema.yml`, and `pytest`.
PostgreSQL is required via DATABASE_URL; do not add a SQLite fallback.
Frontend: `cd frontend`; run `npm ci`, `npm run build`, and `npm test`.

## Masters (TODO: team review)

Lookup/master tables (item types, UOMs, enquiry statuses, ...) subclass `core.models.LookupBase`
and are exposed with `core.viewsets.make_lookup_viewset` under `/api/v1/<module>/masters/<key>/`.
Add a new master by writing a model, a serializer and one registered viewset; do not copy code.

- Every FK to a master uses `on_delete=models.PROTECT`. Never CASCADE or SET_NULL.
- Write masters only through `core.services` (create/update/set_active/set_default/reorder/delete);
  other apps read them through `<app>/selectors.py`.
- Code is case-insensitive unique and locked once any record uses it. Exactly one default per master.
- System records (`is_system`) cannot be deleted or deactivated, nor change code (or `stage`).
- Never branch on a master's name in code: use `code`, or `stage` for enquiry statuses.
- `python manage.py seed_masters` is idempotent; add new seed rows in the app's `services.py`.
