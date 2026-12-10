import { createI18n } from "../../../../lib/i18n";

const en = {
  "qc.title": "Inspection", "qc.empty": "Nothing to inspect", "qc.emptyBody": "Posted receipts appear here.",
  "qc.search": "Search receipt, inspection, PO, supplier…",
  "qc.tab.PENDING": "Pending", "qc.tab.ON_HOLD": "On hold", "qc.tab.COMPLETED": "Completed",
  "qc.result.PASS": "Passed", "qc.result.PARTIAL": "Partly accepted", "qc.result.FAIL": "Failed",
  "qc.receipt": "Receipt", "qc.number": "Inspection", "qc.po": "Purchase order", "qc.supplier": "Supplier", "qc.items": "Items",
  "qc.received": "Received", "qc.receivedBy": "Received by", "qc.inspector": "Inspector", "qc.when": "Inspected", "qc.status": "Status",
  "qc.start": "Start inspection", "qc.startBody": "Once started, receipt {number} can no longer be cancelled.",
  "qc.inspect": "Inspect", "qc.continue": "Continue inspection", "qc.open": "Open inspection",
  "qc.checks": "Measurements", "qc.noChecks": "No measurements are set up for this material.",
  "qc.range": "{min} to {max}", "qc.atLeast": "at least {min}", "qc.atMost": "at most {max}",
  "qc.outOfRange": "Out of range", "qc.accepted": "Accepted ({uom})", "qc.rejected": "Rejected ({uom})", "qc.hold": "On hold ({uom})",
  "qc.acceptAll": "Accept all", "qc.sumOk": "Adds up to {total}", "qc.sumShort": "{left} still to assign", "qc.sumOver": "{over} more than received",
  "qc.mtc": "Mill test certificate attached", "qc.reason": "Why rejected or held?", "qc.photos": "Photos and certificates",
  "qc.save": "Save draft", "qc.complete": "Complete inspection",
  "qc.completeBody": "Rejected quantity creates a draft return and stays owed on the purchase order.",
  "qc.back": "Back", "qc.tab.lines": "Lines", "qc.tab.documents": "Photos", "qc.tab.activity": "Activity",
  "qc.qtyLine": "Accepted {accepted} · Rejected {rejected} · On hold {hold}", "qc.returns": "Return drafts: {list}",
  "qc.reinspect": "Re-inspect held goods", "qc.held": "{qty} {uom} on hold", "qc.acceptNow": "Accept now", "qc.rejectNow": "Reject now",
  "qc.saveDecision": "Save decision", "qc.rejectReason": "Why rejected?",
  "qc.summary": "Inspection {number}: {result}",
} as const;

export const { t } = createI18n(en);
