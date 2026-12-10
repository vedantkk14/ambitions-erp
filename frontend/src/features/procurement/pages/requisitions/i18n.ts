import { createI18n } from "../../../../lib/i18n";

const en = {
  "pr.title": "Purchase Requisitions", "pr.new": "New requisition", "pr.empty": "No requisitions yet",
  "pr.emptyBody": "Raise one from pending shortages, low stock or by hand.", "pr.search": "Search number, item, requester…",
  "pr.status.DRAFT": "Draft", "pr.status.SUBMITTED": "Pending approval", "pr.status.APPROVED": "Approved", "pr.status.REJECTED": "Rejected",
  "pr.status.PARTIALLY_ORDERED": "Partially ordered", "pr.status.ORDERED": "Ordered", "pr.status.CLOSED": "Closed", "pr.status.CANCELLED": "Cancelled",
  "pr.source.SHORTAGE": "Shortage", "pr.source.LOW_STOCK": "Low stock", "pr.source.MANUAL": "Manual", "pr.source.REQUESTED": "Requested",
  "pr.kpi.awaiting": "Approved, awaiting RFQ", "pr.kpi.value": "Total est. value",
  "pr.number": "PR", "pr.requester": "Requester", "pr.priority": "Priority", "pr.requiredBy": "Required by", "pr.lines": "Lines",
  "pr.total": "Est. total", "pr.created": "Created", "pr.item": "Item", "pr.from": "From", "pr.to": "To",
  "pr.department": "Department", "pr.purpose": "Purpose / notes", "pr.details": "Details", "pr.qty": "Qty", "pr.uom": "Unit",
  "pr.rate": "Est. rate (AED)", "pr.amount": "Est. amount", "pr.source": "Source", "pr.addLine": "Add line", "pr.pickItem": "Search item…",
  "pr.stock": "On hand {on} · Locked {locked} · Available {free}", "pr.extra": "+{qty} to free stock",
  "pr.below": "Shortage needs {qty}", "pr.past": "Date has passed", "pr.unpriced": "{n} line(s) without a rate",
  "pr.save": "Save requisition", "pr.noLines": "Add at least one line", "pr.pickRequired": "Pick an item",
  "pr.tab.shortages": "From shortages", "pr.tab.low": "From low stock", "pr.tab.manual": "Manual",
  "pr.noShortages": "No shortages are waiting for purchase.", "pr.noLow": "No item is below its reorder level.",
  "pr.preview": "Create PR ({n})", "pr.previewTitle": "Create purchase requisition", "pr.previewBody": "Shortages are grouped into one line per item.",
  "pr.create": "Create requisition", "pr.useSelected": "Use selected ({n})", "pr.selectItem": "Select {name}",
  "pr.lowLine": "Available {free} · On requisition {order} · Reorder at {reorder}",
  "pr.submit": "Submit", "pr.approve": "Approve", "pr.reject": "Reject", "pr.cancel": "Cancel PR", "pr.recheck": "Re-check stock",
  "pr.rejectTitle": "Reject requisition", "pr.reason": "Reason", "pr.cancelTitle": "Cancel this requisition?",
  "pr.cancelBody": "Its shortages go back to Pending Purchase.", "pr.rejected": "Rejected: {reason}",
  "pr.tabLines": "Lines", "pr.tabChain": "Documents", "pr.tabActivity": "Activity", "pr.noChain": "This requisition was not raised from a material request.",
  "pr.submittedBy": "Submitted", "pr.approvedBy": "Approved",
  "pr.recheckNone": "No stock is available for these lines yet.", "pr.recheckLine": "Shortage {short} · Available {free}",
  "pr.lockInstead": "Lock {qty} instead", "pr.locked": "Stock locked", "pr.done": "Done", "pr.readOnly": "This requisition can no longer be edited.",
  "pr.draftsTitle": "Drafts", "pr.draftsBody": "Requests other modules raised for purchasing; not yet submitted.",
  "pr.draftsEmpty": "No module is waiting on purchasing right now.", "pr.draftsTab": "Drafts", "pr.allTab": "All requisitions",
  "pr.source.linkFor": "For {type} {id}", "pr.merge": "Merge ({n})", "pr.mergeTitle": "Merge requests", "pr.mergeBody": "Combine into one line on one requisition, keeping every source linked.",
} as const;

export type PrKey = keyof typeof en;
export const { t } = createI18n(en);
