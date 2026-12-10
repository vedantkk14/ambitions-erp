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

# Production handoff — milestone B

## B: requests, planning and scheduling (implemented)
- `services/requests.py`: `create_request` is idempotent per
  `(source_type, source_id, source_line_id)` under `DemandSourceLock` +
  `select_for_update`; qty increases persist, decreases below `qty_planned_base`
  raise `below_planned_quantity`. Manual MTS (`source_id=0`, `source_line_id=None`)
  requires a `notes` reason and is excluded from the live-source unique constraint.
  `needs_engineering` is set when no ACTIVE BOM/routing snapshot exists; planning
  then raises `needs_engineering` (see `selectors.engineering_reasons`).
- `services/workflow.py`: request/WO/operation transition tables, `hold_request`/
  `resume_request`, `cancel_request`/`cancel_source` (used by
  `services/public.py`), `short_close_request`. `started(wo)` gates cancellation;
  a started WO blocks cascade cancel with `work_orders_started` and the list of
  blocking WO numbers.
- `services/planning.py`: `plan_request` validates the split sum against
  `qty_base - qty_planned_base`, copies the BOM/routing snapshot onto each new
  WorkOrder, then calls `schedule_locked` (forward, finite-capacity): duration =
  `setup_minutes + run_minutes_per_unit * qty_base`, machine capacity (per hour)
  is taken into account if slower; machines are `select_for_update()`'d in `pk`
  order to avoid scheduler deadlocks; operation placement only uses
  `masters.working_windows()` (so it already skips non-working weekdays,
  holidays, and spans shifts/midnight). `preview_plan` runs the same code inside
  a rolled-back transaction and returns a `signature` (sha256 of the plan) that
  the real `plan` call can be asked to re-check via `preview_signature`.
- `MachineBooking.period` uses a PostgreSQL `ExclusionConstraint` (GiST, needs
  `btree_gist` — added via `BtreeGistExtension()` in migration 0003) so two
  overlapping bookings on the same machine can never both commit, even racing;
  `schedule_locked` catches the resulting `IntegrityError` and raises
  `booking_conflict`.
- `services/availability.py.flag_future_bookings` is called from
  `masters.set_machine_status` when a machine goes to BREAKDOWN/MAINTENANCE: it
  flags (not moves) every future active booking `at_risk`; `selectors.
  work_order_risk`/`request_risk` surface that plus "planned end after required
  date" and "required date already passed".
- API: `ProductionRequestViewSet` and `WorkOrderViewSet` registered at
  `/api/v1/production/requests/` and `/api/v1/production/work-orders/` (see
  `urls.py`). Actions: `cancel`, `hold`, `resume`, `short-close`, `plan`,
  `preview` on requests; `reschedule`, `hold`, `resume`, `cancel`, and a
  list-level `capacity` (query: `work_centre_ids`, `date_from`, `date_to`) on
  work orders. All POST actions accept `Idempotency-Key` via the existing
  `services/idempotency.replay`. `ProductionRequestViewSet.get_queryset` filters
  `at_risk=true|false` in Python (computed, not a DB column) — fine at current
  scale, revisit if the requests table grows large.
- Serializers for B live in `planning_serializers.py` (not `serializers.py`,
  which stays milestone-A masters/engineering only).
- Migration `0003_productionrequest_workorder_workorderoperation_and_more`
  creates ProductionRequest, WorkOrder, WorkOrderOperation, MachineBooking,
  DemandSourceLock, plus the `btree_gist` extension.

# Production handoff — milestone C

## C: material requests, release, job cards, execution, issue/return/WIP (implemented)
- Integration fakes are now real enough to exercise C/D: `integrations/_fake_support.py`
  holds `fakes_allowed()`/`real()`/`next_ref()`, shared by `integrations/inventory.py`
  (`get_available`, `reserve`, `release_reservations`, `issue_material`,
  `return_material`, `record_scrap`, `receive_finished_goods` — all fall through to
  `apps.inventory.services.<name>` first, then the fake) and `integrations/purchase.py`
  (`create_purchase_requisition`, `open_requisition_for`, `close_requisition_for`).
  `PRODUCTION_USE_INTEGRATION_FAKES = True` is now set in `config/settings/dev.py` and
  `test.py` (shared-file changes). The fakes use module-level dicts
  (`inventory.FAKE_STOCK`, `purchase.FAKE_OPEN_REQUISITIONS`); `conftest.py`'s
  autouse `_reset_integration_fakes` clears them before/after every test, since they
  are not transactional. **The real contracts are still TODO for Shri**; this is
  scaffolding only, same shape a real call should return.
- `services/materials.py` (C1, C5): `create_material_request(wo)` explodes the WO's
  BOM/qty single-level via `bom.explode_bom` and is idempotent per WO (unique
  OneToOne). `check_and_reserve(mr)` reserves `min(available, remaining)` per line,
  raises/tops-up a purchase requisition for the remainder — `create_purchase_requisition`
  is additive under the same `(ref_type, ref_id, ref_line_id)` key so topping up a
  shortage never creates a second PR, and a line that stops being short closes its PR.
  `issue_material`/`return_material` enforce reserved/over-issue-tolerance and
  issued-consumed-returned limits; `wip_base()` is `issued - consumed - returned`,
  backed by a DB `CheckConstraint` so it can never go negative. `backflush_consume`
  (standard qty × good+rejected+scrap at an operation) is written now but unused
  until D1's `record_output` calls it.
- `services/execution.py` (C2–C4): `release_work_order` requires every operation to
  have an active machine and the MR fully reserved, **computed live from
  `reserved_base < required_base`** (not the cached `shortage_base` column, which is
  only refreshed by `check_and_reserve` and would otherwise let an unchecked WO
  release) — unless `release_short=True` and the caller actually holds
  `work_order.release_short` and the *first* operation's lines are fully reserved.
  Creates one `JobCard` per `WorkOrderOperation` (JC numbers; added `"JC"` to
  `core.numbering.DOCUMENT_PREFIXES`, a one-line shared-file change). `assign_job_card`
  validates machine (active, right work centre, not down) and operator (active, has
  the work centre in `skills`); changing machine re-books the `WorkOrderOperation`'s
  `MachineBooking`(s) onto the new machine for the same period (same
  `ExclusionConstraint` from B applies, surfaced as `booking_conflict`).
  `start_job_card` refuses a BREAKDOWN/MAINTENANCE machine (`machine_unavailable`) —
  resuming after a downtime pause needs an explicit `set_machine_status(..., "AVAILABLE")`
  first, there's no implicit repair — and enforces one RUNNING job card per machine and
  per operator. `pause_job_card` requires a DOWNTIME or HOLD `ReasonCode` and drives
  the machine to BREAKDOWN/IDLE through `masters.set_machine_status` (so
  `MachineStatusLog` and `flag_future_bookings` keep working unchanged).
  `complete_job_card` marks the next PENDING job card (by operation sequence) READY —
  this is a simplification: real "as their predecessor produces good output" lot
  splitting is D1/D2 territory once `ProductionOutput` exists.
  **`WorkOrderOperation.status` is kept in sync with `JobCard.status`** at every
  transition (release/start/pause/complete/cancel) because `workflow.started()` /
  `check_cancel_orders()` from milestone B still read `WorkOrderOperation.status`.
- `workflow.cancel_order` (B) now cancels the WO's `MaterialRequest` (releasing only
  the *unused* reservation, i.e. `reserved - issued`, back through the inventory
  adapter) and every non-terminal `JobCard` before cancelling the WO itself. The old
  `WorkOrder.reservation_refs` field was removed (reservations now live on
  `MaterialRequestLine.reservation_refs`, `{ref, item_id, qty_base}` dicts, so the
  fake can credit stock back on release/cancel).
- API: `work-orders/{id}/create-material-request/`, `work-orders/{id}/release/`
  (body: `version`, `release_short`); `material-requests/{id}/` (detail with lines),
  `.../check/`; `material-request-lines/{id}/issue/` and `.../return/`; full
  `job-cards/` CRUD-read + `assign/`, `start/`, `pause/`, `resume/`, `complete/`,
  `cancel/`. Serializers in `materials_serializers.py`. All POST actions go through
  the existing `Idempotency-Key` replay.
- Migration `0004_remove_workorder_reservation_refs_jobcard_and_more` — one squashed
  migration (dropped `WorkOrder.reservation_refs`, added `MaterialRequest`,
  `MaterialRequestLine`, `JobCard`, `JobCardTimeLog`, `MaterialIssue`,
  `MaterialReturn`, plus the WIP-never-negative check constraint).

## Production handoff — milestone D

New models (`models.py`, migration `0005_qcchecklistparameter_qcinspection_qcresult_and_more`):
`ProductionOutput` (good/rejected/scrap per job card + shift; `is_correction`/`corrects`
for reversal entries — never edited/deleted; `rejected_disposed_base` tracks how much
of `rejected_base` has been sent to rework or scrap), `QCChecklistParameter` (scoped by
`item_type` or `material_type`, at least one required), `QCInspection` (DRAFT→COMPLETED,
`accepted_base`/`rework_base`/`scrap_base` must sum to `qty_base`), `QCResult` (one row
per checklist parameter, `passed` nullable until recorded).

- **`services/output.py`** (D1): `record_output` locks the job card *and* its work
  order (serializes the flow-limit race) then enforces the flow limit — cumulative
  `good+rejected+scrap` at the first operation ≤ `qty_base * (1 + PRODUCTION_OVERRUN_PCT%)`
  (default 2%, read via `getattr(settings, ...)`, no settings-file entry needed); at
  any later operation, ≤ cumulative **good** output from the immediately preceding
  sequence. It then calls `materials.backflush_consume` in the same transaction.
  `dispose_rejection(output, qty, "REWORK"|"SCRAP", ...)` resolves rejected quantity:
  REWORK opens a `JobCard(is_rework=True, rework_of=<original card>)` at a chosen
  operation; SCRAP calls the inventory fake's `record_scrap`. `correct_output` posts a
  **negative** `ProductionOutput` row (`is_correction=True`), reverses the backflushed
  consumption (`materials.backflush_consume` now also accepts a *negative* `qty_base`
  for this), and refuses once the entry was already dispositioned or its good output
  already reached final QC.
- **Real bug fixed in `materials.backflush_consume`**: a `MaterialRequestLine` whose
  `operation_sequence` is `None` (BOM line has no `operation_sequence` set — the
  common case for a single-operation routing, e.g. `plan_setup`) was never matched by
  `.filter(operation_sequence=sequence)`, so consumption silently stayed at 0. Fixed by
  treating a `None` line as belonging to the work order's *first* operation, matching
  the convention `execution._first_operation_fully_short_free` already established.
- **`services/qc.py`** (D2): `create_qc_inspection` caps `qty` at
  `selectors.pending_qc_qty(wo)` (= good output at the WO's last operation, minus
  qty already inspected) and snapshots the checklist for the item's `item_type`/
  `material_type`. `complete_qc_inspection` requires `accepted+rework+scrap==qty_base`;
  any failed **mandatory** parameter forces `accepted=0` unless the caller has
  `qc.override` and gives `override_reason`. `PRODUCTION_QC_SEPARATION` (default
  `True`, no settings-file entry) blocks an inspector who is also an `Operator` on the
  work order's last (non-rework) job card. Accepted qty calls
  `inventory.receive_finished_goods` with batch `f"{wo.number}-{seq}"`, bumps
  `WorkOrder.qty_accepted_base` and `ProductionRequest.qty_accepted_base`, fires the
  D4 signal (below) **unconditionally** (even if the request's status doesn't change),
  and tries `completion.maybe_complete_work_order`. Rework creates another
  `is_rework=True` job card; scrap calls `record_scrap`.
  **Known simplification**: a rework job card is only created at the *chosen*
  operation; if that operation isn't the work order's last one, its later good
  output is **not** auto-re-routed through the remaining downstream operations —
  there is no fresh pass-through job card per downstream sequence. Fine for a
  single-operation (or rework-at-last-operation) routing; multi-op rework chaining
  is a TODO for whoever picks this up next.
- **`services/completion.py`** (D3): `short_close_work_order` (permission
  `work_order.close`) only works from `IN_PROGRESS`/`ON_HOLD` (not bare `RELEASED` —
  that's what `workflow.cancel_work_order` is for) and only when no job card is
  `RUNNING`; it force-transitions the WO to `COMPLETED` and shrinks the request's
  `qty_planned_base` by the shortfall so the remainder can be re-planned.
  `close_work_order` requires `COMPLETED`, no pending QC
  (`selectors.pending_qc_qty(wo) <= 0`), no open rework card, then releases unused
  reservations (and optionally returns unused issued material to `return_location`)
  and sets the `MaterialRequest` to `CLOSED` before transitioning the WO to `CLOSED`.
  `maybe_complete_work_order` (called only from `qc.py`) and `_rollup_request` roll
  `WorkOrder`/`ProductionRequest` to `COMPLETED` once accepted ≥ qty.
  `material_variance`/`work_order_cost` are plain read helpers — **the view gates
  `work_order_cost` behind `production.cost`**, there is no in-response redaction.
  `PRODUCTION_LABOUR_RATE_PER_HOUR` (default 0, no settings-file entry) prices time
  logs; material cost is `consumed_base * catalog.Item.unit_cost`.
- **D4 status-to-Sales**: `selectors.work_order_risk` gained an "MR shortage without
  an open PR" reason. A **new, separate** signal `signals.production_request_status_changed`
  (kwargs: `request_id, source_type, source_id, source_line_id, status, qty_accepted`)
  was added rather than reusing the existing generic `production_status_changed` —
  that one already has an established, different kwarg shape
  (`document_type/document_id/from_status/to_status/reason/user_id`, asserted by
  `test_permissions_and_rules.py::test_status_signal_is_delivered_after_commit`) and
  is sent generically by `common.transition()` for *any* document, not just requests.
  `requests.emit_status_changed(request)` sends the new signal via
  `transaction.on_commit`; it's called from every place a `ProductionRequest.status`
  actually changes (`workflow.hold_request`/`resume_request`/`cancel_locked_request`/
  `short_close_request`, `execution.start_job_card`, `completion._rollup_request`) and,
  per spec, unconditionally from `qc.complete_qc_inspection` whenever `accepted>0`
  — **team TODO**: confirm the Sales side is fine with two differently-shaped
  signals rather than one; rename/merge if not.
- **D5 dashboard**: `services/dashboard.py` + `GET /api/v1/production/dashboard/`
  (plain `APIView`, not router-registered — `urls.py` adds it ahead of the router).
  Availability = (window − breakdown time) / window, from `MachineStatusLog`
  (`to_status="BREAKDOWN"`); performance = standard run time (routing
  `run_minutes_per_unit * wo.qty_base`) ÷ actual run time, capped at 100%; quality =
  accepted / total produced; OEE = their product. Losses grouped by reason name from
  `ProductionOutput.rejected_reason`/`scrap_reason`. No real data yet to validate OEE
  against a known-good number beyond the fixed-seed test in `test_output.py`.
- API additions: `work-orders/{id}/short-close/`, `.../close/`, `.../cost/`,
  `.../create-qc-inspection/`; `job-cards/{id}/record-output/`;
  `production-outputs/{id}/dispose/` and `.../correct/`; `qc-inspections/{id}/complete/`
  (+ list/retrieve); `GET dashboard/`. Serializers in the new `output_serializers.py`
  (kept separate from `materials_serializers.py`/`planning_serializers.py`, matching
  the one-file-per-milestone pattern).

## Open TODOs
- Real inventory/purchase contracts: agree `get_available`, `reserve`,
  `issue_material`, `return_material`, `record_scrap`, `receive_finished_goods`,
  `create_purchase_requisition` with Shri; swap the fakes for `apps.inventory.services.*`
  / `apps.purchase.services.*` (the adapters already prefer a real implementation
  if one appears under that name).
- Frontend C6/D6 and B3 not started; backend contract is stable to build against.
- Catalog owner: item-specific conversions (coil weight must not be invented),
  location selectors, raw-wire seed items; sample BOMs still skip with warnings.
- Confirm with the team whether request/WO hold-resume should get their own
  permission codes instead of reusing `production_request.cancel` / `work_order.hold`.
- Shared frontend connections: App.tsx, layout/navigation.ts, shared/auth/api.ts.
  Merge PR #2 into vedant after the three approvals required by AGENTS.md.
