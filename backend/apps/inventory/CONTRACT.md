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

| Function | Module | Status |
| --- | --- | --- |
| `reserve` | services | **STUB** (reads real availability, holds nothing) |
| `release` | services | **STUB** |
| `issue_material` | services | **STUB** |
| `receive_finished_goods` | services | **STUB** |
| everything else below | both | real |

**Renamed:** the result of `issue_material` and `receive_finished_goods` is now `MovementReceipt`.
It was called `StockMovement`, which is now the ledger model. Its fields are unchanged.

---

## Stubs

Names, arguments and return types are fixed; only the bodies will change. Stubs save nothing,
so do not rely on `STUB-…` references surviving into the real version.

### `reserve(*, item_ref, qty, source_type, source_ref, source_line_ref, uom=None, user=None) -> Reservation`

Hold stock for a document line (`source_type` `"MR"` or `"SO"`). A shortage is **not** an error.
Until it is real, two calls can claim the same stock.

`Reservation(reservation_ref: str | None, reserved_qty: Decimal, shortage_qty: Decimal)`.
`reservation_ref` is `None` when nothing was free.

Errors: `unknown_item`, `invalid_quantity`, `unknown_uom`.

```python
services.reserve(
    item_ref="inv_012", qty=D("500"), source_type="MR", source_ref="MR-1", source_line_ref="L1"
)
# Reservation(reservation_ref='STUB-RSV-MR-L1', reserved_qty=Decimal('480.000'),
#             shortage_qty=Decimal('20.000'))
```

### `release(*, reservation_ref, qty=None, reason, user=None) -> Release`

Free reserved stock; `qty=None` means everything left. `qty` is in the base unit.

`Release(reservation_ref: str, released_qty: Decimal | None)`. The stub returns your `qty` back.

Errors: `reason_required`, `invalid_quantity`.

```python
services.release(reservation_ref="STUB-RSV-MR-L1", reason="MR cancelled")
# Release(reservation_ref='STUB-RSV-MR-L1', released_qty=None)
```

### `issue_material(*, reservation_ref, qty, user=None) -> MovementReceipt`

Issue reserved material to the shop floor. `qty` is in the base unit.

`MovementReceipt(movement_ref: str, qty: Decimal)`.

Errors: `invalid_quantity`.

```python
services.issue_material(reservation_ref="STUB-RSV-MR-L1", qty=D("20"))
# MovementReceipt(movement_ref='STUB-ISS-STUB-RSV-MR-L1', qty=Decimal('20'))
```

### `receive_finished_goods(*, item_ref, qty, production_ref, batch="", uom=None, user=None) -> MovementReceipt`

Put finished goods into stock. The stub adds nothing.

Errors: `unknown_item`, `invalid_quantity`, `unknown_uom`.

```python
services.receive_finished_goods(item_ref="inv_017", qty=D("50"), production_ref="PRD-1")
# MovementReceipt(movement_ref='STUB-FG-PRD-1', qty=Decimal('50'))
```

---

## Reading stock (`selectors.py`)

**Available** is stock in STORE or WAREHOUSE locations, minus locked. QC_HOLD, WIP and SCRAP
stock counts as on hand but is never available. `locked` is always 0 until reservations are real.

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

### `check_availability(lines) -> list[dict]`

What `reserve` would give, without doing it. `lines`: dicts with `item_ref`, `qty` and optional
`uom`. Earlier lines claim stock first.

Errors: `unknown_item`, `invalid_quantity`, `unknown_uom`.

```python
selectors.check_availability([{"item_ref": "inv_012", "qty": D("500")}])
# [{'item_ref': 'inv_012', 'required': Decimal('500'), 'available': Decimal('480.000'),
#   'to_reserve': Decimal('480.000'), 'shortage': Decimal('20.000')}]
```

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
| `summarise(rows, avg_cost)` | same dict as `get_stock_summary` | `summarise(list(balances([item.pk])), D("9800"))` → `{'on_hand': Decimal('480.000'), …}` |
| `movements()` | `StockMovement` queryset, newest first | `movements().filter(item=item).first()` → `<StockMovement: OPENING 480.000 (OPENING-STOCK)>` |
| `stock_locations()` | active `core.Location` queryset that can hold stock | codes → `WH-A, WH-B, YARD, STORE, QC` |

---

## Writing stock (`services.py`)

These change real stock. Other modules should normally use the functions in "Stubs"; call these
only for movements that have no function of their own, and agree it with the inventory owner.

### `post_movement(*, user=None, **fields) -> StockMovement`

Fields: `item`, `location` (model instances), `qty` (signed `Decimal`, base unit),
`movement_type` (`OPENING, GRN, ISSUE, FG_RECEIPT, DISPATCH, TRANSFER_OUT, TRANSFER_IN,
ADJUSTMENT, RETURN`), `source_type`, `source_id`, and optionally `source_line_id`, `batch`,
`unit_cost` (fils, inbound only), `created_at`.

Errors: `insufficient_stock` (409, `services.InsufficientStock`), `invalid_quantity`,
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
