# Inventory contract

What other apps may call. **Write** through `apps/inventory/services.py`, **read** through
`apps/inventory/selectors.py`. Do not touch inventory tables directly.

```python
from decimal import Decimal as D
from apps.inventory import selectors, services
```

## Rules for every function

- **Item ids** are `catalog.Item.ref` (a string such as `"inv_012"`), passed as `item_ref` / `item_id`.
- **Quantities** are `Decimal`, never `float`. `uom` is a unit code (`"KG"`, `"TON"`, …) and
  defaults to the item's base unit. Returned quantities are always in the base unit.
- **Money** is integer AED fils.
- **Errors** are `apps.core.exceptions.DomainError` with an `error_code`. Raised inside a DRF view,
  they become the standard `{error:{code,message,details}}` response.
- **Permissions** are not checked here. The caller checks them first.

## Status

**There are no stubs left.** Every function here reads and writes real data. Requisitions move
shortages to IN_PR and fill `pr_line_ref`. Still to come: `expected_arrival`, `will_be_late`, and
the ORDERED and RECEIVED statuses.

### Changed since the stubs: update your code

| Before | Now |
| --- | --- |
| `reserve` returned a shortage when stock was short | raises `InsufficientStock`. Use `process_material_request` for partial reservation plus shortage |
| `reserve` returned `Reservation` | returns `ReservationReceipt` (`Reservation` is now the model) |
| refs looked like `STUB-RSV-…` | real numbers, `LCK-2026-0001`. Discard any stored `STUB-` refs |
| `issue_material` / `receive_finished_goods` returned `StockMovement` | return `MovementReceipt` (`StockMovement` is the ledger model) |
| `check_availability(lines)` | `check_availability(mr)` |

---

## Material requests

Most Production code only needs these four. Build a `MaterialRequestData` from your own model
and pass it in; inventory stores no foreign key to Production.

```python
from apps.inventory.mr_data import MaterialRequestData, MRLine

mr = MaterialRequestData(
    number="MR-DOC",  # your document number
    lines=(MRLine("MR-DOC-L1", "inv_016", D("4"), "TON"),),  # line_ref, item_ref, qty, uom
    status="OPEN",  # OPEN, CANCELLED or CLOSED
    production_ref="PRQ-1",
    demand_type="MTO",
    demand_ref="SO-1",
    required_by=None,
    priority="Normal",
)
```

`line_ref` identifies the line forever: keep it stable across edits and never reuse it.

### `selectors.check_availability(mr) -> list[dict]`

Preview only. Lines for the same item share stock in order.
Errors: `unknown_item`, `invalid_quantity`, `unknown_uom`.

```python
selectors.check_availability(mr)
# [{'line_ref': 'MR-DOC-L1', 'item_ref': 'inv_016', 'required': Decimal('4000.000'),
#   'already_reserved': Decimal('0'), 'available': Decimal('3000.000'),
#   'to_reserve': Decimal('3000.000'), 'shortage': Decimal('1000.000')}]
```

### `services.process_material_request(mr, *, user=None) -> dict`

Reserves what it can and records the rest as shortages. Safe to run again.
Errors: `mr_not_open`, `unknown_item`, `invalid_quantity`, `unknown_uom`.

```python
services.process_material_request(mr)
# {'reservations': ['LCK-2026-0004'], 'warnings': [], 'status': 'PARTIALLY_READY',
#  'lines': [{'line_ref': 'MR-DOC-L1', 'item_ref': 'inv_016', 'required': Decimal('4000.000'),
#             'reserved': Decimal('3000.000'), 'issued': Decimal('0.000'),
#             'shortage': Decimal('1000.000')}]}
```

### `selectors.get_mr_material_status(mr) -> dict`

`status` (`PENDING`, `PARTIALLY_READY`, `MATERIAL_READY`) and `lines`, as in the example above
without `reservations` and `warnings`.

### `services.handle_mr_change(mr, *, user=None) -> list[str]`

Call **after** you save an edit, cancellation or closure, passing the new state. More quantity
reserves or records the extra; less releases the excess; removed lines and cancelled requests
release everything and cancel PENDING_PURCHASE shortages. Returns warnings to show the user
(for example a shortage already in a requisition).

```python
services.handle_mr_change(cancelled_mr)  # []
```

---

## Reservations

### `reserve(*, item_ref, qty, source_type, source_ref, source_line_ref, uom=None, required_by=None, user=None) -> ReservationReceipt`

All or nothing, from STORE and WAREHOUSE stock, oldest receipt first. For documents that are not
material requests (`source_type` `"SO"`).
Errors: `insufficient_stock` (409, `details["available"]`), `unknown_item`, `invalid_quantity`,
`unknown_uom`.

```python
services.reserve(
    item_ref="inv_012", qty=D("20"), source_type="SO", source_ref="SO-1", source_line_ref="1"
)
# ReservationReceipt(reservation_ref='LCK-2026-0005', reserved_qty=Decimal('20.000'),
#                    shortage_qty=Decimal('0'))
# Asking for 9999:
# InsufficientStock: Only 360.000 of RM-MS-SQ60 is available to reserve.
```

### `release(*, reservation_ref, qty=None, reason, user=None) -> Release`

`qty=None` releases everything left.
Errors: `reason_required`, `unknown_reservation`, `reservation_closed`, `invalid_quantity`.

```python
services.release(reservation_ref="LCK-2026-0004", qty=D("500"), reason="Smaller batch")
# Release(reservation_ref='LCK-2026-0004', released_qty=Decimal('500.000'))
```

### `issue_material(*, reservation_ref, qty, user=None) -> MovementReceipt`

Posts ISSUE movements from the reserved lots. `movement_ref` is the movement id, or ids separated
by commas when several lots were used.
Errors: `unknown_reservation`, `reservation_closed`, `invalid_quantity`.

```python
services.issue_material(reservation_ref="LCK-2026-0004", qty=D("20"))
# MovementReceipt(movement_ref='47', qty=Decimal('20.000'))
```

### `dispatch_goods(*, reservation_ref, qty, user=None) -> MovementReceipt`

Same as `issue_material` but posts DISPATCH movements instead of ISSUE: for finished goods
leaving as a sale, not raw material going into production. Same errors.

```python
services.dispatch_goods(reservation_ref="LCK-2026-0009", qty=D("12"))
# MovementReceipt(movement_ref='55', qty=Decimal('12.000'))
```

### `receive_finished_goods(*, item_ref, qty, production_ref, batch="", uom=None, location=None, user=None) -> MovementReceipt`

Posts FG_RECEIPT into a store or warehouse; `location` is a code, default `WH-B`.
Errors: `unknown_item`, `invalid_quantity`, `unknown_uom`, `unknown_location`, `batch_required`.

```python
services.receive_finished_goods(item_ref="inv_017", qty=D("50"), production_ref="WO-1")
# MovementReceipt(movement_ref='48', qty=Decimal('50.000'))
```

---

## Purchasing hooks

Used by `purchase`; other modules should not need them.

| Function (`services.py`) | Does |
| --- | --- |
| `claim_shortages(ids) -> list[Shortage]` | locks PENDING_PURCHASE shortages; `unknown_shortage`, `shortage_not_pending` |
| `mark_shortages_in_pr({id: line_ref})` | PENDING_PURCHASE to IN_PR |
| `return_shortages(ids)` | IN_PR back to PENDING_PURCHASE, or CANCELLED if the request no longer needs it |
| `cover_shortage(id, *, user=None) -> ReservationReceipt` | reserves what is available for the shortage's own line and shrinks it |
| `set_max_level(*, item_ref, max_level)` | replenishment target for low stock |

`selectors.shortages(ids)` and `selectors.stock_levels()` (settings with a reorder level) are the
matching reads.

---

## Reading stock (`selectors.py`)

**Available** is stock in STORE or WAREHOUSE locations, minus reserved. QC_HOLD, WIP and SCRAP
stock counts as on hand but is never available or reserved.

### `get_available(item_ref) -> Decimal`

Errors: `unknown_item`.

```python
selectors.get_available("inv_001")  # Decimal('18450.000')
```

### `get_stock_summary(item_id, location_id=None) -> dict`

`item_id` is the item ref; `location_id` is a `core.Location` primary key.

Errors: `unknown_item`.

```python
selectors.get_stock_summary("inv_001")
# {'on_hand': Decimal('22450.000'), 'locked': Decimal('0'),
#  'in_inspection': Decimal('4000.000'), 'available': Decimal('18450.000'), 'value': 7677900}
```

`value` is not permission-filtered. Show it only to users with `inventory.value`.

### `get_item(item_ref) -> catalog.Item`

Errors: `unknown_item`.

```python
selectors.get_item("inv_012")  # <Item: RM-MS-SQ60 - MS square tube 60×60×2.0 mm>
```

### `to_base_qty(item, qty, uom=None) -> Decimal`

Validates a positive quantity and converts it to the item's base unit.

Errors: `invalid_quantity`, `unknown_uom`.

```python
selectors.to_base_qty(selectors.get_item("inv_001"), D("2"), "TON")  # Decimal('2000.000000')
```

### Lower-level reads

These take the item's **numeric primary key** (`item.pk`), not its ref. They raise no domain errors.

| Function | Returns | Example → response |
| --- | --- | --- |
| `balances(item_ids=None, location_id=None)` | `StockBalance` queryset of lots holding stock | `balances([item.pk])` → one row: YARD, batch `""`, `on_hand` 480.000 |
| `average_costs(item_ids)` | `{item pk: Decimal fils}` | `average_costs([item.pk])` → `{27: Decimal('9800.000000')}` |
| `total_on_hand(item_id)` | `Decimal` | `total_on_hand(item.pk)` → `Decimal('480.000')` |
| `locked_by_lot(item_ids)` | `{(item pk, location pk, batch): Decimal}` | `locked_by_lot([item.pk])` → `{}` when nothing is reserved |
| `summarise(rows, avg_cost, locks=None)` | same dict as `get_stock_summary` | `summarise(list(balances([item.pk])), D("9800"))` → `{'on_hand': Decimal('480.000'), …}` |
| `movements()` | `StockMovement` queryset, newest first | `movements().filter(item=item).first()` → `<StockMovement: OPENING 480.000 (OPENING-STOCK)>` |
| `stock_locations()` | active `core.Location` queryset that can hold stock | codes → `WH-A, WH-B, YARD, STORE, QC` |

---

## Writing stock (`services.py`)

These change real stock. Other modules should normally use the functions above; call these
only for movements that have no function of their own, and agree it with the inventory owner.

### `post_movement(*, user=None, **fields) -> StockMovement`

Fields: `item`, `location` (model instances), `qty` (signed `Decimal`, base unit),
`movement_type` (`OPENING, GRN, ISSUE, FG_RECEIPT, DISPATCH, TRANSFER_OUT, TRANSFER_IN,
ADJUSTMENT, RETURN, RETURN_FROM_PRODUCTION`), `source_type`, `source_id`, and optionally
`source_line_id`, `batch`, `unit_cost` (fils, inbound only), `created_at`.

Errors: `insufficient_stock` (409, `services.InsufficientStock`), `stock_locked` (409,
`services.StockLocked`: an outflow may not take reserved stock), `invalid_quantity`,
`invalid_type`, `batch_required`.

```python
services.post_movement(
    item=item,
    location=yard,
    qty=D("-30"),
    movement_type="ISSUE",
    source_type="MI",
    source_id="MI-1",
)
# <StockMovement: ISSUE -30.000 (MI-1)>
# Taking more than is there:
# InsufficientStock: Not enough RM-MS-SQ60 in YARD: 450.000 on hand, 9999.000 requested.
```

### `post_movements(inputs, *, user=None) -> list[StockMovement]`

Same, for a list of `services.MovementInput` (same fields). All or nothing.

```python
services.post_movements(
    [
        services.MovementInput(
            item=item,
            location=yard,
            qty=D("-30"),
            movement_type="ISSUE",
            source_type="MI",
            source_id="MI-1",
        )
    ]
)
# [<StockMovement: ISSUE -30.000 (MI-1)>]
```

### `return_material(*, item, location, qty, source_type, source_id, source_line_id="", reservation_ref="", reason, user=None) -> MovementReceipt`

Dedicated function for material coming back from production (or any other issuing app).
Posts a `RETURN_FROM_PRODUCTION` movement. Caps `qty` at the net amount still outstanding for
this exact `(source_type, source_id, source_line_id)` ref — issued so far (`ISSUE` movements)
minus what has already been returned against it — and raises `InsufficientStock` if `qty`
exceeds that.

```python
services.return_material(
    item=item,
    location=yard,
    qty=D("5"),
    source_type="MR",
    source_id="MR-1",
    source_line_id="12",
    reason="Excess cut off the job",
)
# MovementReceipt(movement_ref='...', qty=Decimal('5.000'))
# Returning more than was issued and not yet returned:
# InsufficientStock: Only 0 of RM-MS-SQ60 was issued against MR-1 and not yet returned.
```

### `import_stock(*, rows, file_name, size, failed=0, error_csv="", user=None) -> StockImport`

Each row (`sku`, `location` code, `qty` counted, optional `batch`, `unit_cost`) sets one lot to the
counted quantity by posting the difference as `OPENING`.

Errors: `import_invalid`; `details["rows"]` lists every bad row and nothing is written.

```python
services.import_stock(
    rows=[{"sku": "RM-MS-SQ60", "location": "YARD", "qty": D("500")}],
    file_name="count.csv",
    size=60,
)
# StockImport with ok_rows=1, skus=['RM-MS-SQ60']
```

### `seed_opening_stock() -> int`

Development data only (`python manage.py seed_inventory`). Returns movements created;
0 when run again.

```python
services.seed_opening_stock()  # 44 on an empty database, then 0
```
