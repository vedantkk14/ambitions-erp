import { createI18n } from "../../../../lib/i18n";

const en = {
  "rcv.title": "Receiving", "rcv.new": "New receipt", "rcv.empty": "No receipts yet",
  "rcv.emptyBody": "Record goods as they arrive against a purchase order.", "rcv.search": "Search number, PO, supplier, DN…",
  "rcv.tab.DRAFT": "Draft", "rcv.tab.PENDING": "Pending inspection", "rcv.tab.INSPECTED": "Inspected", "rcv.tab.CANCELLED": "Cancelled",
  "rcv.number": "Receipt", "rcv.po": "Purchase order", "rcv.supplier": "Supplier", "rcv.dn": "Supplier delivery note no.",
  "rcv.vehicle": "Vehicle no.", "rcv.driver": "Driver", "rcv.when": "Received", "rcv.by": "Received by", "rcv.location": "Location",
  "rcv.items": "Items", "rcv.status": "Status",
  "rcv.pickPo": "Which order arrived?", "rcv.choosePo": "Choose a purchase order", "rcv.noOpenPo": "No purchase order is waiting for goods.",
  "rcv.header": "Delivery", "rcv.due": "Still due: {qty}", "rcv.qty": "Quantity received ({uom})", "rcv.batch": "Batch / heat no.",
  "rcv.packages": "Packages", "rcv.weight": "Net weight (kg)", "rcv.remarks": "Remarks",
  "rcv.overReason": "More than 2% over what is due. Why accept it?", "rcv.photos": "Photos and delivery note",
  "rcv.saveDraft": "Save draft", "rcv.toPhotos": "Save and add photos", "rcv.post": "Post receipt",
  "rcv.postBody": "The goods go to QC Hold. They are not available until inspected.",
  "rcv.edit": "Continue draft", "rcv.cancel": "Cancel receipt", "rcv.reason": "Reason",
  "rcv.cancelled": "Cancelled: {reason}", "rcv.inQc": "In QC Hold, waiting for inspection.", "rcv.over": "Over-delivery accepted: {reason}", "rcv.overTitle": "Over-delivery",
  "rcv.tab.lines": "Lines", "rcv.tab.documents": "Photos", "rcv.tab.activity": "Activity",
  "rcv.item": "Item", "rcv.received": "Received", "rcv.inStock": "In stock units", "rcv.notEditable": "This receipt can no longer be changed.",
  "rcv.close": "Back",
} as const;

export const { t } = createI18n(en);
