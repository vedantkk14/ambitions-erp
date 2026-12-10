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
| `rfq_number` | the active RFQ holding this line, or empty |

## `selectors.get_selected_lines_for_po(rfq) -> list[dict]`

For purchase orders (Stage 5): the winning quantities of an `RFQ` instance, one group per supplier.
Empty unless the RFQ is EVALUATED.

| Key | Meaning |
| --- | --- |
| `supplier_code`, `supplier_name`, `quote_ref` | one group per supplier |
| `currency`, `fx_rate_to_aed` | quote currency and the rate frozen when the quote was entered |
| `payment_terms`, `delivery_terms` | as quoted |
| `lines[]` | `rfq_line`, `pr_line_ref`, `item_ref`, `sku`, `qty`, `uom` (base unit), |
| | `unit_price` (minor units of `currency` per `quoted_uom`), `quoted_uom`, `conversion`, |
| | `price_aed` (fils per base unit), `total_aed` (fils), `expected_delivery`, `required_by` |

## RFQ reads and writes

Reads (`selectors.py`): `compare_rfq(rfq)`, `suggest_suppliers(item_ids)`.
Writes (`services.py`): `create_rfq`, `send_rfq`, `send_reminder`, `mark_no_response`,
`mark_declined`, `expire_quotes`, `record_quote`, `import_quote_excel`, `select_winners`,
`select_recommended`, `cancel_rfq`. A requisition line sits in at most one active RFQ, and its
requisition cannot be cancelled meanwhile (`in_rfq`). Blacklisted suppliers, expired quotes and
non-responders cannot be selected.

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

## Files on purchase documents

`document_services` owns every upload: `save_document(owner_type, owner_ref, doc_type, name, content,
user=, supplier=, replace=)` stores pdf/xlsx/xls/jpg/png up to 10 MB at
`<owner type>/<document number>/<file name>`; `documents_for`, `open_document`, `delete_document`
and `upload_other` are what the API calls. Files are served only by
`GET /api/v1/purchase/documents/<id>/download/` after the parent's view permission passes, never
by a public URL. The RFQ sent as PDF, the quote template and each quotation become files
automatically; only `OTHER` files can be deleted, by their uploader or `document.delete_any`, while
the parent is editable. `RFQSupplier.attachment` is legacy and no longer written.

## Suppliers and item mapping

`supplier_services` owns writes (`create_supplier`, `update_supplier`, `set_status`, `delete_supplier`,
`create_mapping`, `update_mapping`, `set_preferred`, `delete_mapping`, `bulk_create`); reads are in
`supplier_selectors`. Rules: unique TRN and code, a reason for On hold / Blacklisted, one primary
contact, one preferred supplier per item, no mapping to a blacklisted supplier. A supplier used on an
RFQ or purchase order cannot be deleted (put it on hold); deleted rows are retired, never removed.
Reading needs `supplier.view`, writing `supplier.edit` / `mapping.edit`, status `supplier.status`;
bank details need `supplier.bank` and last prices `price.view`.

## Purchase orders

Statuses: `DRAFT → PENDING_APPROVAL → APPROVED → SENT → PARTIALLY_RECEIVED → RECEIVED → CLOSED`,
plus `SHORT_CLOSED` and `CANCELLED`. An order counts as **on order** while it is `APPROVED`,
`SENT` or `PARTIALLY_RECEIVED`.

### Reads for other modules (`apps.purchase.selectors`)

| Function | Returns |
| --- | --- |
| `get_on_order(item_ref)` | `Decimal` still to arrive, in the item's base unit. |
| `get_expected_arrival("<MR no>/<line id>")` | `{expected_arrival: date \| None, will_be_late: bool \| None, status: str}` |
| `get_open_po_lines(supplier_code=None)` | Lines with a balance: `po_number, line_id, supplier_code, item_ref, sku, uom, qty_ordered, qty_received, qty_balance, purchase_uom, conversion, expected_delivery, overdue` |

`inventory.selectors.get_stock_summary(item_ref)` includes the same figure as `on_order`.

### Writes (`apps.purchase.po_services`)

`create_pos_from_rfq`, `create_po_direct`, `update_po` (drafts only), `submit_po`, `approve_po`,
`reject_po`, `send_po`, `amend_po`, `cancel_po`, `short_close_po`. All take the order's `version`
(the RFQ's for `create_pos_from_rfq`) and the acting `user`.

- Approval needs `purchase_order.approve` and a different person from the creator/submitter,
  unless the approver also has `purchase_order.approve_own`.
  Above `PURCHASE_ORDER_APPROVAL_LIMIT_AED` (setting, default 50,000) it needs
  `purchase_order.approve_unlimited`.
- Approval marks requisition quantities as ordered, sets linked shortages to `ORDERED` with an
  expected arrival (through `inventory.services.mark_shortages_ordered`) and updates the
  supplier's last price. Cancel and short close hand the open quantity back.
- Approved orders change only through `amend_po`, which keeps a revision. A higher total goes
  back to `PENDING_APPROVAL`.
- Receiving (Stage 6) will write `PurchaseOrderLine.qty_received`, in the item's base unit.

### API (`/api/v1/purchase/`)

`purchase-orders/` (list), `purchase-orders/overview/`, `purchase-orders/direct/`,
`purchase-orders/{number}/` (GET, PUT) with `submit/ approve/ reject/ send/ amend/ cancel/
short-close/ revisions/ pdf/`, and `rfqs/{number}/po-preview/`, `rfqs/{number}/create-pos/`.

## Still to come

Three-way match with supplier invoices (`GoodsReceiptNote.invoice_match_status` stays `PENDING`).
Minimum order quantities are stored on `ItemSupplier` but not yet used to round suggestions.

## Material receipts

`DRAFT → POSTED → CANCELLED`; a posted receipt also has `inspection_status`
`PENDING → IN_PROGRESS → DONE` (set by inspection, Stage 7).

### `selectors.get_receipts_pending_inspection() -> list[dict]`

Posted receipts not yet inspected, oldest first: `receipt_number, po_number, supplier_code,
supplier_dn_no, received_at, inspection_status, location` (QC hold code) and `lines`:
`line_id, item_ref, sku, qty` (base unit), `uom, batch`.

### Writes (`apps.purchase.receipt_services`)

`create_receipt`, `update_receipt` (drafts), `post_receipt`, `cancel_receipt`.

- Posting writes `RECEIPT` stock movements into the QC hold location, costed at the PO price
  after discount × the order's rate (no VAT), raises the PO lines' `qty_received` and sets the
  order to `PARTIALLY_RECEIVED` or `RECEIVED`. On order = ordered − received.
- More than 2% above a line's balance needs `receiving.over_tolerance` and a reason.
- A repeated delivery note number for a supplier is a warning, not an error.
- A posted receipt can be cancelled only while inspection is `PENDING`; it reverses the stock
  and the order quantities.

### API

`/api/v1/purchase/receipts/` (GET, POST), `counts/`, `open-orders/`, `{number}/` (GET, PUT),
`{number}/post/`, `{number}/cancel/`.

## Inspections

One per posted receipt: `DRAFT → COMPLETED`, result `PASS`, `PARTIAL` or `FAIL`. No stock moves.

### `selectors.get_inspections_ready_for_grn() -> list[dict]`

Completed inspections with accepted goods, oldest first: `inspection_number, receipt_number,
po_number, supplier_code, inspected_at` and `lines`: `inspection_line_id, receipt_line_id,
po_line_id, item_ref, sku, qty_accepted` (base unit), `uom, batch`. A later hold decision can
raise `qty_accepted`, so GRN must track how much of each line it has already taken.

### Writes (`apps.purchase.inspection_services`)

`start_inspection`, `update_inspection`, `complete_inspection`, `resolve_hold`.

- Needs `qc.inspect`; the receiver cannot inspect their own delivery without `qc.inspect_own`.
- Accepted + rejected + hold must equal the received quantity (purchase unit).
- Rejected quantity raises the PO line's `qty_rejected`, reopening its balance, and creates a
  draft `PurchaseReturn`.
- The receipt's `inspection_status` is `IN_PROGRESS` while anything is on hold, else `DONE`.

### API

`/api/v1/purchase/inspections/` (GET queue, POST start), `counts/`, `{number}/` (GET, PUT),
`{number}/complete/`, `{number}/resolve-hold/`; parameters under
`/api/v1/purchase/masters/inspection-parameters/`.

## Goods receipt notes and returns

One GRN per completed inspection, once nothing is left on hold.

### Writes (`apps.purchase.grn_services`)

- `create_grn(inspection_number, location="", user=)` drafts it (or returns the existing one).
- `post_grn(number, version=, user=)`, in one transaction:
  1. `GRN` movements out of QC hold and into the store. The average cost moves here, not on receipt.
  2. Order line `qty_accepted`; the order is `CLOSED` when everything is accepted and nothing is owed.
  3. The goods are locked for the shortages behind the order's requisition line, earliest
     `required_by` first (`inventory.services.cover_shortages_from_receipt`). The rest stays free.
  4. Affected material requests are re-read; their status is logged for production.
- `post_return(number, version=, user=)`: a `RETURN` movement out of QC hold.

A posted GRN or return cannot change (`already_posted`). Correct with a return or an adjustment.

### API

`grns/` (GET, POST), `grns/counts/`, `grns/{number}/` (GET, PUT store), `grns/{number}/post/`,
`returns/{number}/`, `returns/{number}/post/`.
Permissions: `grn.view`, `grn.post`, `purchase_return.view`, `purchase_return.post`.

