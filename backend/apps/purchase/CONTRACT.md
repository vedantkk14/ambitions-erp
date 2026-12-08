# Purchase: what other modules may call

Quantities are `Decimal` in the item's base unit; money is integer fils. Business-rule failures
raise `apps.core.exceptions.DomainError`; a stale `version` raises `VersionConflict`.

## `selectors.get_approved_pr_lines() -> list[dict]`

For RFQs and purchase orders (Stage 4): lines of APPROVED and PARTIALLY_ORDERED requisitions that
still have something to order, earliest `required_by` first.

| Key | Meaning |
| --- | --- |
| `pr_number`, `line_id`, `line_ref` | `line_ref` is `PR-2026-0001/12` |
| `item_ref`, `sku`, `uom` | the item and its base unit |
| `qty`, `qty_open` | requested, and requested minus ordered |
| `required_by`, `priority` | date or `None`; Normal, High or Urgent |
| `est_rate` | fils per base unit, or `None` |
| `shortage_ids` | inventory shortages this line covers |

## Other reads (`selectors.py`)

`suggest_low_stock_lines()`, `item_options()`, `approval_block(requisition, user)` (empty string
when the user may approve), `approval_limit_fils()`.

## Writes (`services.py`)

`create_pr_from_shortages`, `create_pr`, `update_pr`, `submit_pr`, `approve_pr`, `reject_pr`,
`cancel_pr`, `recheck_stock`, `lock_instead`. All but the first two take the requisition `number`
and its `version`.

| Status | Edit | Submit | Approve / reject | Cancel |
| --- | --- | --- | --- | --- |
| DRAFT, REJECTED | yes | yes | no | yes |
| SUBMITTED | no | no | yes | yes |
| APPROVED | no | no | no | yes, unless something is ordered |
| others | no | no | no | no |

## Approval

The creator and the submitter cannot approve. `purchase_requisition.approve` covers totals up to
`PURCHASE_APPROVAL_LIMIT_AED` (setting, default 50,000) with every line priced;
`purchase_requisition.approve_unlimited` covers everything.

## Still to come

Stage 4 adds suppliers (`suggested_supplier` is empty text until then) and minimum order
quantities. Stage 5 sets `qty_ordered` and the PARTIALLY_ORDERED, ORDERED and CLOSED statuses.
