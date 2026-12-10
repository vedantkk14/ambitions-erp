import { createI18n } from "../../lib/i18n";

/**
 * Procurement strings. Keys are typed so a missing translation is a compile error.
 * Add `ar` (or other locales) later with the same keys; logical CSS is already RTL-ready.
 * Interpolation: `{name}`.
 */
const en = {
  /* nav */
  "nav.dashboard": "Procurement Dashboard", "nav.suppliers": "Suppliers", "nav.mapping": "Item-Supplier Mapping", "nav.pending": "Pending Purchase", "nav.requisitions": "Purchase Requisitions", "nav.rfqs": "RFQs", "nav.orders": "Purchase Orders", "nav.receiving": "Receiving", "nav.inspection": "Inspection", "nav.grn": "Goods Receipt Notes",
  /* roles / dev */
  "role.admin": "Admin", "role.proc_manager": "Procurement manager", "role.buyer": "Buyer", "role.viewer": "Viewer",
  "role.director": "Director", "role.prod_manager": "Production manager", "role.supervisor": "Supervisor",
  "dev.viewingAs": "Demo · viewing as", "dev.switchRole": "Switch demo user and role", "dev.role": "Role",
  "dev.failLists": "Simulate server errors", "dev.conflict": "Conflict on next save (409)",
  /* common */
  "common.all": "All", "common.cancel": "Cancel", "common.clear": "Clear", "common.days": "days", "common.delete": "Delete",
  "common.done": "Done", "common.edit": "Edit", "common.loading": "Loading…", "common.noMatches": "No matches",
  "common.print": "Print", "common.save": "Save", "common.saveChanges": "Save changes", "common.search": "Search",
  "common.uploading": "Uploading…", "common.actions": "Actions",
  /* statuses */
  "status.active": "Active", "status.onHold": "On hold", "status.blacklisted": "Blacklisted",
  /* errors & validation */
  "errors.conflict": "Updated by someone else — reload to continue.", "errors.forbidden": "You don’t have permission to do that.",
  "errors.notFound": "Not found", "errors.server": "Something went wrong on the server. Please try again.",
  "errors.validation": "Some fields need attention.", "errors.loadList": "We couldn’t load this list.",
  "errors.loadDoc": "We couldn’t load this record.", "errors.rowErrors": "Some rows have errors — see the highlighted lines.",
  "v.required": "Required", "v.email": "Enter a valid email", "v.phone": "Enter a valid phone number", "v.atLeastOne": "Select at least one",
  "v.trn": "TRN must be exactly 15 digits", "v.trnUae": "TRN is required for UAE suppliers", "v.trnDuplicate": "Another supplier already uses this TRN",
  "v.integer": "Whole number only", "v.min0": "Must be 0 or more", "v.max365": "Must be 365 or less", "v.gt0": "Must be greater than 0",
  "v.reasonRequired": "A reason is required", "v.reasonMin": "Enter at least {n} characters", "v.onePrimary": "Only one primary contact",
  "v.iban": "Enter a valid IBAN (e.g. AE07…)", "v.swift": "Enter a valid SWIFT/BIC (8 or 11 characters)",
  "v.itemUnknown": "Unknown item", "v.supplierUnknown": "Unknown supplier", "v.supplierBlacklisted": "Supplier is blacklisted",
  "v.duplicatePair": "This item is already mapped to this supplier", "v.duplicateInFile": "Duplicate pair in this batch",
  /* list */
  "list.bulk": "Bulk actions", "list.clearFilters": "Clear filters", "list.clearSelection": "Clear selection", "list.export": "Export CSV",
  "list.exportSelected": "Export {n} selected", "list.filters": "Filters", "list.next": "Next page", "list.prev": "Previous page",
  "list.noResults": "No results match your filters", "list.noResultsBody": "Try a different search or clear filters.",
  "list.pagination": "Pagination", "list.range": "{from}–{to} of {count}", "list.searchPlaceholder": "Search code, name…",
  "list.selectPage": "Select all on this page", "list.selectRow": "Select row", "list.selected": "{n} selected",
  "list.showResults": "Show {n} results", "list.status": "Status", "list.statusFilter": "Filter by status",
  /* columns */
  "col.code": "Code", "col.supplier": "Supplier", "col.type": "Type", "col.categories": "Categories", "col.category": "Category",
  "col.trn": "TRN", "col.terms": "Currency · terms", "col.leadTime": "Lead time", "col.docs": "Documents", "col.status": "Status",
  "col.country": "Country", "col.currency": "Currency", "col.item": "Item", "col.supplierItemCode": "Supplier item code",
  "col.purchaseUom": "Purchase UOM", "col.lastPrice": "Last price", "col.moq": "MOQ", "col.validTill": "Valid till",
  "col.docType": "Document", "col.number": "Number", "col.expiry": "Expiry", "col.po": "PO", "col.date": "Date", "col.value": "Value",
  /* tabs / detail */
  "tab.overview": "Overview", "tab.contacts": "Contacts", "tab.items": "Items", "tab.bank": "Bank", "tab.documents": "Documents",
  "tab.performance": "Performance", "tab.activity": "Activity",
  "doc.chain": "Document chain", "doc.sections": "Sections", "doc.noActivity": "No activity yet.",
  "doc.expiredAgo": "Expired {n}d ago", "doc.expiresIn": "Expires in {n}d", "doc.expires": "expires {date}", "doc.valid": "Valid",
  "doc.validUntil": "Valid until {date}",
  "conflict.title": "Updated by someone else", "conflict.body": "This record changed since you opened it. Reload to get the latest version — your unsaved edits will be replaced.",
  "conflict.reload": "Reload",
  "print.footer": "Printed {date} · Ambitions ERP", "print.supplier": "Supplier profile", "print.mapping": "Item–supplier terms",
  /* form */
  "form.general": "General", "form.taxLicence": "Tax & licence", "form.commercial": "Commercial terms",
  "form.fixErrors": "Please fix {n} field(s) highlighted below.", "form.unsaved": "Unsaved changes",
  "draft.found": "You have an unsaved draft from {date}.", "draft.restore": "Restore draft", "draft.discard": "Discard",
  "guard.title": "Leave without saving?", "guard.body": "Your changes will be lost. A draft is kept on this device.", "guard.leave": "Leave page",
  "lines.add": "Add row", "lines.edit": "Edit row {n}", "lines.empty": "No lines yet.", "lines.remove": "Remove row {n}",
  "lines.row": "Row {n}", "lines.rowHasErrors": "This row has errors",
  /* attachments */
  "att.title": "Attachments", "att.choose": "Choose files", "att.drop": "Drag files here or", "att.limits": "PDF, images, Excel · up to {mb} MB each",
  "att.none": "No attachments yet.", "att.remove": "Remove {name}", "att.tooLarge": "{name} is larger than {mb} MB",
  /* permissions */
  "perm.hidden": "Hidden — requires price permission", "perm.bank": "Bank details are visible to finance and procurement managers only.",
  "perm.noEdit": "You don’t have permission to edit this. Switch role in the demo bar to try.", "perm.status": "Only procurement managers can change supplier status.",
  /* pickers & stock */
  "picker.item": "Search code, name or spec…", "picker.supplier": "Search supplier…", "picker.mapped": "Mapped",
  "picker.onHoldWarn": "Supplier is on hold: {reason}", "picker.docsExpiredWarn": "Supplier has expired compliance documents.",
  "picker.docsExpiringWarn": "Supplier documents expire within 30 days.",
  "stock.onHand": "On hand", "stock.available": "Available", "stock.onOrder": "On order",
  /* dashboard */
  "dash.activeSuppliers": "Active suppliers", "dash.activeSuppliersCap": "Available for sourcing",
  "dash.inactiveSuppliers": "On hold / blacklisted", "dash.inactiveSuppliersCap": "Not available for new orders",
  "dash.docAlerts": "Suppliers with doc alerts", "dash.docAlertsCap": "Expired or expiring ≤30 days",
  "dash.mappings": "Item–supplier pairs", "dash.mappingsCap": "Mapped sources",
  "dash.expiredPrices": "Expired prices", "dash.expiredPricesCap": "Need a fresh quote",
  "dash.unmappedItems": "Unmapped items", "dash.unmappedItemsCap": "No supplier linked",
  "dash.expiringDocs": "Expiring supplier documents", "dash.noExpiring": "All supplier documents are valid.",
  "dash.expiredPricesList": "Expired supplier prices", "dash.noExpiredPrices": "All supplier prices are current.",
  "dash.unmappedList": "Items without a supplier", "dash.suppliersByCategory": "Suppliers by category",
  "dash.categoryChartLabel": "Suppliers by category: {list}", "dash.supplierCount": "{n} suppliers", "dash.viewAll": "View all",
  /* suppliers */
  "supplier.new": "New supplier", "supplier.create": "Create supplier", "supplier.empty": "No suppliers yet",
  "supplier.emptyBody": "Add your first supplier to start sourcing.", "supplier.kpiDocs": "Docs expiring ≤30d",
  "supplier.docsAlertFilter": "Expiring or expired", "supplier.docsExpired": "Docs expired", "supplier.docsExpiring": "Docs expiring",
  "supplier.leadDays": "{n} days", "supplier.changeStatus": "Change status", "supplier.statusHelp": "On hold and Blacklisted need a reason. Blacklisted suppliers are hidden from pickers.",
  "supplier.statusReason": "Reason", "supplier.blacklistWarn": "Blacklisted suppliers are hidden from supplier pickers and cannot be mapped to items.",
  "supplier.address": "Address", "supplier.city": "City", "supplier.name": "Legal name", "supplier.tradeLicence": "Trade licence",
  "supplier.tradeLicenceNo": "Trade licence no.", "supplier.tradeLicenceExpiry": "Trade licence expiry", "supplier.createdBy": "Created",
  "supplier.updated": "Last updated", "supplier.noContacts": "No contacts.", "supplier.noDocs": "No certificates or documents.",
  "supplier.noItems": "No items mapped to this supplier yet.", "supplier.primary": "Primary", "supplier.paymentTerms": "Payment terms",
  "supplier.leadTimeDays": "Lead time (days)", "supplier.addContact": "Add contact", "supplier.addDoc": "Add document",
  "supplier.certDocs": "Certificates & documents", "supplier.certHelp": "ISO and licence expiry dates drive the ≤30-day warning badges.",
  "supplier.trnHelpUae": "UAE suppliers must have a 15-digit Tax Registration Number.", "supplier.trnHelpForeign": "TRN is optional for suppliers outside the UAE.",
  "supplier.trnHint": "15 digits, e.g. 100234567800003", "supplier.dupTitle": "Possible duplicate supplier",
  "supplier.dupTrn": "same TRN", "supplier.dupName": "similar name",
  "supplier.lockedBlacklisted": "This supplier is blacklisted — details are locked. Change the status to edit.",
  "contact.name": "Name", "contact.role": "Role", "contact.email": "Email", "contact.phone": "Phone",
  "bank.name": "Bank", "bank.account": "Account name", "bank.iban": "IBAN", "bank.swift": "SWIFT / BIC",
  "bank.help": "Visible to finance and procurement managers only.",
  "perf.onTime": "On-time delivery", "perf.rejection": "Rejection rate", "perf.avgLead": "Avg. lead time",
  "perf.history": "Recent purchase orders", "perf.noHistory": "No purchase orders yet.",
  /* mapping */
  "mapping.new": "New mapping", "mapping.create": "Create mapping", "mapping.empty": "No mappings yet",
  "mapping.emptyBody": "Link items to suppliers with price, UOM and lead time.", "mapping.view": "Group by",
  "mapping.byItem": "By item", "mapping.bySupplier": "By supplier", "mapping.preferred": "Preferred",
  "mapping.makePreferred": "Make preferred", "mapping.makePreferredFor": "Make {supplier} preferred for {item}",
  "mapping.expired": "Price expired", "mapping.expiredOn": "Expired {date}", "mapping.expiredBanner": "The quoted price has expired. Request a new quote before ordering.",
  "mapping.tabExpired": "Expired price", "mapping.tabOnHold": "Supplier on hold", "mapping.tabUnmapped": "Unmapped items",
  "mapping.kpiPairs": "Item–supplier pairs", "mapping.kpiExpired": "Expired prices", "mapping.kpiOnHold": "Supplier not active",
  "mapping.kpiUnmapped": "Unmapped items", "mapping.allMapped": "Every item has at least one supplier.", "mapping.mapSupplier": "Map supplier",
  "mapping.import": "Import CSV", "mapping.bulkAdd": "Bulk add", "mapping.bulkHelp": "Each row is validated (duplicates, blacklisted suppliers) before anything is saved.",
  "mapping.bulkHint": "Nothing is saved until every row is valid.", "mapping.saveAll": "Save {n} rows", "mapping.rowReady": "Ready",
  "mapping.rowIncomplete": "Incomplete row", "mapping.conv": "Conv.",
  "mapping.deleteTitle": "Delete {n} mapping(s)?", "mapping.deleteBody": "If you delete a preferred mapping, another supplier for that item becomes preferred.",
  "mapping.duplicateBlocked": "This item is already mapped to this supplier.", "mapping.openExisting": "Open existing mapping",
  "mapping.pair": "Item & supplier", "mapping.uomSection": "Unit of measure", "mapping.uomHelp": "How the supplier sells it, and how many base units one purchase unit contains.",
  "mapping.conversion": "Base units ({base}) per purchase unit", "mapping.conversionHint": "1 {uom} = {qty}",
  "mapping.priceSection": "Price & validity", "mapping.lastPricePer": "Last price per {uom}",
  "mapping.fxHint": "≈ {aed} at mock rate {rate}", "mapping.landedBase": "AED per base unit",
  "mapping.preferredLabel": "Preferred supplier for this item", "mapping.preferredHelp": "Exactly one supplier per item is preferred; it is listed first for that item.",
  "mapping.replacesPreferred": "This will replace {name} as the preferred supplier.", "mapping.firstIsPreferred": "This is the first supplier for this item, so it will be preferred.",
  "mapping.stock": "Stock position", "mapping.otherSuppliers": "All suppliers for this item",
  /* import */
  "import.help": "Columns: item_code, supplier_code, purchase_uom, conversion, price, currency, lead_time_days (+ optional supplier_item_code, moq, valid_till yyyy-mm-dd, preferred yes/no).",
  "import.template": "Download template", "import.choose": "Choose a CSV file to preview", "import.select": "Select CSV",
  "import.missingCols": "Missing required columns: {cols}", "import.tooMany": "Up to 500 rows per import.",
  "import.unknownItem": "Unknown item {code}", "import.unknownSupplier": "Unknown supplier {code}", "import.badDate": "valid_till must be yyyy-mm-dd",
  "import.badPrice": "price is not a number", "import.preview": "Preview", "import.valid": "{n} valid", "import.invalid": "{n} with errors",
  "import.line": "Line", "import.ok": "OK", "import.skipNote": "{n} row(s) with errors will be skipped.", "import.allGood": "All rows are valid.",
  "import.importN": "Import {n} rows",
  "doc.general": "General", "doc.upload": "Add file", "doc.none": "No files yet.", "doc.view": "View {name}", "doc.download": "Download {name}",
  "doc.deleteTitle": "Delete this file?", "doc.loadFailed": "We couldn't load the files.",
  "doc.type.QUOTATION": "Quotation", "doc.type.RFQ_SENT": "RFQ as sent", "doc.type.EXCEL_TEMPLATE": "Quote template",
  "doc.type.PO_PDF": "Purchase order PDF", "doc.type.OTHER": "Other",
} as const;

export type I18nKey = keyof typeof en;
export const { t, tMsg } = createI18n(en);
