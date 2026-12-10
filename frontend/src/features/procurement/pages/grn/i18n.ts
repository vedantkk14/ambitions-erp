import { createI18n } from "../../../../lib/i18n";

const en = {
  "grn.title": "Goods Receipt Notes", "grn.empty": "Nothing to post", "grn.emptyBody": "Completed inspections with accepted goods appear here.",
  "grn.search": "Search GRN, inspection, PO, supplier…",
  "grn.tab.READY": "Ready to post", "grn.tab.POSTED": "Posted",
  "grn.number": "GRN", "grn.inspection": "Inspection", "grn.receipt": "Receipt", "grn.po": "Purchase order", "grn.supplier": "Supplier",
  "grn.items": "Items", "grn.status": "Status", "grn.when": "Posted", "grn.by": "Posted by", "grn.store": "Store",
  "grn.invoice": "Invoice match", "grn.invoice.PENDING": "Pending",
  "grn.create": "Create GRN", "grn.createBody": "Prepare the goods receipt note for inspection {number}. Nothing moves until you post it.",
  "grn.open": "Open GRN",
  "grn.preview": "What posting will do",
  "grn.stockIn": "Stock +{qty} to {store}", "grn.avg": "New average cost {cost} / {uom} (was {old})",
  "grn.poBalance": "Purchase order balance {qty}", "grn.willLock": "Will lock {qty} to {mr}", "grn.stillShort": "{qty} still short",
  "grn.free": "{qty} free stock",
  "grn.post": "Post GRN", "grn.postBody": "Stock moves into {store} and is locked for the waiting requests. A posted GRN cannot be edited; correct it with a return or an adjustment.",
  "grn.posted": "Posted. This record is read-only.", "grn.locked": "{qty} locked to {mr}", "grn.noLocks": "Nothing was waiting for these goods: all of it is free stock.",
  "grn.mr.MATERIAL_READY": "Material ready", "grn.mr.PARTIALLY_READY": "Partly ready", "grn.mr.PENDING": "Waiting for material",
  "grn.tab.lines": "Lines", "grn.chain": "Document chain", "grn.batch": "Batch", "grn.unitCost": "Unit cost",
  "grn.returns": "Purchase returns",
  "ret.title": "Purchase return", "ret.DRAFT": "Draft", "ret.POSTED": "Posted",
  "ret.post": "Post return", "ret.postBody": "{qty} leaves QC hold and goes back to {supplier}. This cannot be undone.",
  "ret.item": "Item", "ret.qty": "Quantity", "ret.reason": "Reason", "ret.when": "Posted",
} as const;

export const { t } = createI18n(en);
