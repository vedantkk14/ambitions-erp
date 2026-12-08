# Production handoff — milestone A

## Exact dependencies
- Catalog models: `Item`, `ItemType`, `UnitOfMeasure`, `UomConversion`.
- Item fields: `id`, `ref`, `code`, `name`, `is_active`, `item_type`, `base_uom`.
- Item-type flags: `can_produce` for outputs; `is_stocked` for components;
  both the item and its item type must be active for new references.
- UOM fields: `id`, `code`, `is_active`, `decimals`; base quantities use item `base_uom`.
- Catalog selectors used: `list_items`, `find_uom`, `find_conversion`.
- Conversion fields: `from_uom_id`, `factor`; direct multiply / inverse divide.
- Existing `convert_quantity` rounds to six decimals, so the adapter instead uses
  `find_conversion` and preserves Decimal precision until the required boundary.
- Locations: `core.models.Location` (not catalog/inventory); FK uses PROTECT.
- Inventory and purchase `services.py` contain no usable service contracts yet.
- Core: `BaseModel` (`created_by`, `updated_by`, `is_active`, `version`, timestamps),
  `BaseQuerySet.active()`, `BaseModelSerializer`, `BaseModelViewSet`, `BaseModelAdmin`.
- Core helpers: `get_current_user`, `HasPermission`, `audit`, `DomainError`,
  `VersionConflict`, `StandardPagination`; permission discovery reads `PERMISSIONS`.

## Adapters and stubs
- `integrations/catalog.py`: `items`, `item`, `uom`, `convert`; real read-only calls.
- `integrations/inventory.py`: `require_inventory`; raises `IntegrationUnavailable`.
- `integrations/purchase.py`: `require_purchase`; raises `IntegrationUnavailable`.
- No backend integration fakes exist or are enabled; the fake-setting path is TODO.
- `services/public.py` exports `create_production_request`,
  `cancel_production_request`, `get_production_status` via `services/__init__.py`.
  These are explicit A-only STUBs: create returns id 0 / number and status STUB;
  cancel/status return empty lists; calls are logged, no requests are persisted.
- Frontend CRUD mocks are separate: `api/engineering.ts`; the real/mock switch
  reuses `VITE_USE_MOCK_MASTERS`. Mock explosion explicitly requires the backend.

## Numbering and design
- Existing `core.numbering.DOCUMENT_PREFIXES`: PRQ, WO, MR, QC; A allocates none.
- Future documents must call `core.services.next_number` inside their transaction.
- JC is absent; add its prefix only when job cards are implemented, through review.
- Operational models inherit BaseModel; `revision` is the per-item engineering
  version, while `version` remains the optimistic-lock token. Never overwrite it.
- Writes live in production services. Masters use PROTECT; deletion is soft.
- Lifecycle transitions lock rows, check transition tables/version, append history
  and audit, then emit `production_status_changed` robustly after commit.
- EngineeringLock serializes revisions; BOM graph edits also take a PostgreSQL
  advisory transaction lock. Partial unique constraints enforce one ACTIVE/item.
- Quantities are Decimal(18,4); stored conversion uses ROUND_HALF_UP at four places.
  Explosion recomputes conversions at precision 50 and applies ROUND_CEILING last.
- Explosion aggregates by component/operation; level/path retain the first origin.
- Working windows use Asia/Dubai; weekdays default Mon–Fri; night shifts belong
  to their start date. Breaks are centered; holidays also clip overnight spillover.
- Idempotency replay is atomic, scoped by user/endpoint/key, expires after 24 hours,
  checks payload hashes, and preserves the submit key through frontend token refresh.

## Open TODOs
- B: replace Sales STUB bodies with persisted requests/statuses and agreed signals.
- B/C: connect future bookings and running/open job cards to machine/operator guards.
- C: agree inventory/purchase contracts; add explicitly gated dev/test-only fakes.
- Catalog owner: item-specific conversions (coil weight must not be invented),
  location selectors, and raw-wire seed items; sample BOMs currently skip with warnings.
- Confirm centered-break policy and aggregated-path semantics with the client/team.
- D: connect remaining simulated dashboard output, QC, costs and work-order widgets.
- Shared frontend connections: App.tsx, layout/navigation.ts, shared/auth/api.ts.
  Merge PR #2 into vedant after the three approvals required by AGENTS.md; start B there.
