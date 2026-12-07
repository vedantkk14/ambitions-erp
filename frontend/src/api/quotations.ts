import { ZodError } from "zod";
import {
  quotationFormSchema,
  quotationListSchema,
  quotationLookupsSchema,
  quotationRevisionSchema,
  quotationSchema,
  quotationSummarySchema,
  type Currency,
  type LostReason,
  type Quotation,
  type QuotationActivity,
  type QuotationForm,
  type QuotationLine,
  type QuotationListParams,
  type QuotationStatus,
  type ServerQuotationAction,
} from "../types/quotation";
import {
  approvalCheck,
  DEFAULT_VAT_PCT,
  EXPIRY_WARNING_DAYS,
  fromAed,
  QUOTE_VALIDITY_DAYS,
  quoteTotals,
  toAedMinor,
} from "../lib/quotationMath";
import { addDays, daysBetween, dubaiToday } from "../lib/formatters";
import { quotationActions, salespeople, type SessionUser } from "../lib/permissions";
import { customers, exchangeRates, items, termsTemplates } from "./salesMasterData";

// In-memory mock of the Django REST endpoints under /api/sales/quotations/.
// Replace these functions with authenticated requests; keep the response shapes.

export const PAGE_SIZE = 20;
import { ApiError } from "./http";
export { ApiError };
const delay = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
let sequence = 0;
const nextId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(sequence += 1)}`;

/** Sales order ids are derived from their number in the mock: SO-2026-0007 → so-0007. */
export const salesOrderIdFor = (number: string) => `so-${number.slice(-4)}`;
const personName = (id: string) => salespeople.find((p) => p.id === id)?.name ?? "Unknown";
const at = (date: string, hours: number) => new Date(Date.parse(`${date}T05:00:00Z`) + hours * 3_600_000).toISOString();

type SeedLine = [itemIndex: number, qty: number, discount?: number];
interface Seed {
  c: number; project: string; site: string; sp: string; ago: number; status: QuotationStatus;
  cur?: Currency; lines: SeedLine[]; install?: boolean; lost?: LostReason; so?: string; revised?: boolean;
}
const seeds: Seed[] = [
  { c: 0, project: "DIP Phase 3 perimeter", site: "Dubai Investment Park 2", sp: "u-omar", ago: 2, status: "draft", lines: [[0, 1850, 5], [13, 620], [11, 1850]], install: true },
  { c: 1, project: "Site B security upgrade", site: "Al Quoz Industrial 4", sp: "u-ravi", ago: 3, status: "pending_approval", lines: [[7, 2, 12], [8, 3, 12], [12, 5]] },
  { c: 2, project: "Hatta wadi gabion walls", site: "Hatta, Dubai", sp: "u-sara", ago: 6, status: "approved", lines: [[5, 640, 5], [6, 180, 5], [9, 2200]] },
  { c: 9, project: "Sohar port logistics yard", site: "Sohar, Oman", sp: "u-faisal", ago: 25, status: "won", cur: "OMR", lines: [[3, 420, 8], [7, 2, 5]] , so: "SO-2026-0003" },
  { c: 6, project: "Riyadh metro depot fencing", site: "Riyadh, KSA", sp: "u-faisal", ago: 50, status: "won", cur: "SAR", lines: [[4, 1300, 6], [8, 4]] , so: "SO-2026-0001" },
  { c: 4, project: "Geosynthetic lining · Phase 2", site: "Dubai South", sp: "u-sara", ago: 70, status: "won", lines: [[9, 12000, 4], [10, 3600, 4]] , so: "SO-2026-0002" },
  { c: 3, project: "Expo road widening barriers", site: "Expo City Dubai", sp: "u-omar", ago: 35, status: "lost", lines: [[0, 2400, 8]], lost: "Price" },
  { c: 7, project: "Jeddah warehouse compound", site: "Jeddah Industrial City, KSA", sp: "u-ravi", ago: 4, status: "draft", cur: "SAR", lines: [[1, 900], [8, 1]] },
  { c: 5, project: "Al Dhafra solar plant boundary fencing and access gates for the northern and southern compounds", site: "Al Dhafra, Abu Dhabi", sp: "u-faisal", ago: 9, status: "pending_approval", lines: [[0, 6800, 14], [13, 2300, 10]] },
  { c: 0, project: "Jebel Ali warehouse gates", site: "JAFZA South", sp: "u-omar", ago: 12, status: "won", lines: [[7, 1], [8, 2], [12, 3]], install: true , so: "SO-2026-0004" },
  { c: 11, project: "Sharjah school sports field", site: "Al Rahmaniya, Sharjah", sp: "u-ravi", ago: 15, status: "won", lines: [[1, 520, 5], [8, 2]] , so: "SO-2026-0005" },
  { c: 2, project: "Al Qudra lake gabion edging", site: "Al Qudra, Dubai", sp: "u-sara", ago: 90, status: "lost", lines: [[5, 300]], lost: "Competitor" },
  { c: 8, project: "Labour camp perimeter", site: "Tabuk, KSA", sp: "u-faisal", ago: 45, status: "sent", cur: "SAR", lines: [[0, 3200, 6]] },
  { c: 1, project: "Dubai Hills villa boundary", site: "Dubai Hills Estate", sp: "u-omar", ago: 28, status: "won", lines: [[4, 410, 3], [8, 1]] , so: "SO-2026-0006" },
  { c: 10, project: "Muscat airport cargo fence", site: "Muscat, Oman", sp: "u-ravi", ago: 60, status: "lost", cur: "OMR", lines: [[3, 260, 10]], lost: "Timeline" },
  { c: 3, project: "Al Maktoum airport perimeter", site: "Dubai World Central", sp: "u-sara", ago: 20, status: "won", lines: [[3, 1600, 7], [7, 3, 5], [12, 3]], install: true , so: "SO-2026-0007" },
  { c: 9, project: "Duqm refinery temporary fencing", site: "Duqm, Oman", sp: "u-faisal", ago: 1, status: "draft", cur: "OMR", lines: [[0, 4000]] },
  { c: 4, project: "Meydan landscape geogrid", site: "Meydan, Dubai", sp: "u-omar", ago: 16, status: "won", lines: [[10, 5200]] , so: "SO-2026-0008" },
  { c: 6, project: "King Salman park perimeter", site: "Riyadh, KSA", sp: "u-sara", ago: 23, status: "sent", cur: "SAR", lines: [[4, 2200, 9], [8, 2]], revised: true },
  { c: 5, project: "Mussafah yard extension", site: "Mussafah, Abu Dhabi", sp: "u-ravi", ago: 100, status: "won", lines: [[2, 380, 5]] , so: "SO-2026-0009" },
  { c: 0, project: "Business Bay site hoarding", site: "Business Bay, Dubai", sp: "u-omar", ago: 7, status: "pending_approval", lines: [[2, 240, 15], [13, 240]] },
  { c: 11, project: "Ajman marina gates", site: "Ajman", sp: "u-faisal", ago: 38, status: "sent", lines: [[8, 2, 5]] },
  { c: 3, project: "Al Barsha stormwater gabions", site: "Al Barsha, Dubai", sp: "u-omar", ago: 10, status: "won", lines: [[5, 420, 4], [9, 1600]], revised: true , so: "SO-2026-0010" },
  { c: 1, project: "Damac Lagoons site fencing", site: "Damac Lagoons, Dubai", sp: "u-sara", ago: 75, status: "lost", lines: [[0, 3000, 5]], lost: "Spec mismatch" },
  { c: 2, project: "Mushrif park playground fence", site: "Mushrif Park, Dubai", sp: "u-ravi", ago: 0, status: "draft", lines: [[1, 350], [8, 1], [12, 1]], install: true },
];

const flow: QuotationStatus[] = ["draft", "pending_approval", "approved", "sent", "won"];
function seedActivity(q: Quotation, needsApproval: boolean): QuotationActivity[] {
  const log: QuotationActivity[] = [{ id: nextId("a"), at: at(q.date, 4), userName: q.createdByName, action: "Created quotation" }];
  const reached = (status: QuotationStatus) =>
    q.status === "lost" ? flow.indexOf(status) <= flow.indexOf("sent") : flow.indexOf(q.status) >= flow.indexOf(status);
  const approver = q.createdBy === "u-sara" ? "Faisal Ahmed" : "Sara Nasser";
  if (reached("pending_approval") && (needsApproval || q.status === "pending_approval"))
    log.push({ id: nextId("a"), at: at(q.date, 6), userName: q.createdByName, action: "Submitted for approval" });
  if (reached("approved"))
    log.push(needsApproval
      ? { id: nextId("a"), at: at(q.date, 22), userName: approver, action: "Approved" }
      : { id: nextId("a"), at: at(q.date, 6), userName: q.createdByName, action: "Submitted — approved automatically" });
  if (reached("sent")) log.push({ id: nextId("a"), at: at(q.date, 26), userName: q.createdByName, action: "Marked as sent" });
  if (q.status === "won") log.push({ id: nextId("a"), at: at(q.date, 24 * 9), userName: q.createdByName, action: "Marked as won" });
  if (q.status === "lost") log.push({ id: nextId("a"), at: at(q.date, 24 * 12), userName: q.createdByName, action: "Marked as lost", note: q.lostReason?.reason });
  if (q.salesOrderRef) log.push({ id: nextId("a"), at: at(q.date, 24 * 10), userName: q.createdByName, action: `Converted to sales order ${q.salesOrderRef}` });
  return log;
}

function buildSeed(seed: Seed, index: number, revision: number, today: string): Quotation {
  const customer = customers[seed.c];
  const currency = seed.cur ?? "AED";
  const rate = exchangeRates[currency];
  const date = addDays(today, -(seed.ago + (seed.revised && revision === 0 ? 8 : 0)));
  const lines: QuotationLine[] = seed.lines.map(([itemIndex, qty, discount = 0], lineIndex) => {
    const item = items[itemIndex];
    const install = item.code.startsWith("INS") || item.code.startsWith("CIV");
    return {
      id: `l${index}-${revision}-${lineIndex}`,
      itemId: item.id,
      description: item.name,
      specification: item.specification,
      section: seed.install ? (install ? "Installation" : "Supply") : null,
      uom: item.uom,
      uomId: item.salesUomId ?? null,
      qty,
      unitPrice: fromAed(item.unitPrice, rate),
      discountPct: seed.revised && revision === 0 ? Math.max(0, discount - 4) : discount,
      vatPct: currency === "AED" ? DEFAULT_VAT_PCT : 0,
      unitCost: fromAed(item.unitCost, rate),
    };
  });
  const number = `QT-2026-${String(101 + index).padStart(4, "0")}`;
  const createdBy = seed.sp;
  const latest = !seed.revised || revision === 1;
  const status: QuotationStatus = latest ? seed.status : "sent";
  const quote: Quotation = {
    id: `q${101 + index}r${revision}`,
    number,
    revision,
    status,
    customerId: customer.id,
    customerName: customer.name,
    contactId: customer.contacts[0]?.id ?? null,
    projectName: seed.project,
    siteLocation: seed.site,
    // Demo classification, cycling through the seeded masters.
    sectorId: 1 + (index % 9),
    jobTypeId: 1 + ((index * 2) % 9),
    scopeOfWorkId: 1 + (index % 5),
    enquiryRef: index % 3 === 0 ? `EN-${1060 + index}` : "",
    salespersonId: seed.sp,
    salespersonName: personName(seed.sp),
    date,
    validUntil: addDays(date, QUOTE_VALIDITY_DAYS),
    currency,
    exchangeRate: rate,
    priceBasis: seed.install ? "Supply & Install" : currency === "AED" ? "Delivered" : "Ex-works",
    paymentTerms: customer.paymentTerms,
    deliveryPeriod: seed.install ? "4–6 weeks from order" : "2–3 weeks from order",
    useSections: Boolean(seed.install),
    lines,
    termsTemplate: seed.install ? "install" : currency === "AED" ? "standard" : "export",
    terms: termsTemplates.find((t) => t.id === (seed.install ? "install" : currency === "AED" ? "standard" : "export"))!.body,
    notes: "",
    attachments: index % 4 === 0 ? [{ id: `f${index}`, name: "Site layout drawing.pdf", size: 482_133 }] : [],
    createdBy,
    createdByName: personName(createdBy),
    createdAt: at(date, 4),
    updatedAt: at(date, 4),
    version: 1,
    supersededBy: seed.revised && revision === 0 ? `q${101 + index}r1` : null,
    lostReason: latest && seed.lost ? { reason: seed.lost, note: seed.lost === "Competitor" ? "Competitor quoted 12% lower with local stock." : "" } : null,
    salesOrderRef: latest ? (seed.so ?? null) : null,
    salesOrderId: latest && seed.so ? salesOrderIdFor(seed.so) : null,
    activity: [],
  };
  quote.activity = seedActivity(quote, approvalCheck(lines).required);
  if (quote.supersededBy)
    quote.activity.push({ id: nextId("a"), at: at(addDays(today, -seed.ago), 3), userName: quote.createdByName, action: "Superseded by Rev 1" });
  if (seed.revised && revision === 1)
    quote.activity.unshift({ id: nextId("a"), at: at(date, 3), userName: quote.createdByName, action: "Revision 1 created from Rev 0", note: "Client requested better pricing." });
  return quote;
}

const db = (() => {
  const today = dubaiToday();
  const quotes: Quotation[] = [];
  seeds.forEach((seed, index) => {
    if (seed.revised) quotes.push(buildSeed(seed, index, 0, today));
    quotes.push(buildSeed(seed, index, seed.revised ? 1 : 0, today));
  });
  return { quotes, nextNumber: 101 + seeds.length, nextSalesOrder: 1060 };
})();

/** Open quotes past their validity date are labelled Expired automatically. */
function normalize(quote: Quotation, today = dubaiToday()) {
  if (
    !quote.supersededBy &&
    ["pending_approval", "approved", "sent"].includes(quote.status) &&
    quote.validUntil < today
  ) {
    quote.status = "expired";
    quote.activity.push({ id: nextId("a"), at: new Date().toISOString(), userName: "System", action: "Marked as expired", note: `Valid until ${quote.validUntil} has passed.` });
  }
  return quote;
}
const latestQuotes = () => db.quotes.filter((q) => !q.supersededBy).map((q) => normalize(q));
const grandTotal = (q: Pick<Quotation, "lines">) => quoteTotals(q.lines).total;
function findQuote(id: string) {
  const quote = db.quotes.find((q) => q.id === id);
  if (!quote) throw new ApiError(404, "This quotation doesn't exist.", "not_found");
  return normalize(quote);
}
const log = (quote: Quotation, user: string, action: string, note?: string) =>
  quote.activity.push({ id: nextId("a"), at: new Date().toISOString(), userName: user, action, ...(note ? { note } : {}) });
const touch = (quote: Quotation) => {
  quote.version += 1;
  quote.updatedAt = new Date().toISOString();
};

export async function listQuotations(params: QuotationListParams) {
  await delay();
  const search = params.q.trim().toLowerCase();
  const filtered = latestQuotes().filter(
    (q) =>
      (!search || [q.number, q.customerName, q.projectName].some((v) => v.toLowerCase().includes(search))) &&
      (!params.sp || q.salespersonId === params.sp) &&
      (!params.from || q.date >= params.from) &&
      (!params.to || q.date <= params.to) &&
      (!params.cur || q.currency === params.cur),
  );
  const status_counts: Record<string, number> = { all: filtered.length };
  for (const q of filtered) status_counts[q.status] = (status_counts[q.status] ?? 0) + 1;
  const rows = filtered
    .filter((q) => params.status === "all" || q.status === params.status)
    .map((q) => ({ ...q, grandTotal: grandTotal(q) }));
  const desc = params.sort.startsWith("-");
  const field = params.sort.replace(/^-/, "");
  const value = (row: (typeof rows)[number]): string | number =>
    field === "grandTotal" ? toAedMinor(row.grandTotal, row.exchangeRate)
      : field === "customer" ? row.customerName.toLowerCase()
      : field === "validUntil" ? row.validUntil
      : field === "number" ? row.number
      : row.date;
  rows.sort((a, b) => {
    const x = value(a), y = value(b);
    const order = x < y ? -1 : x > y ? 1 : b.number.localeCompare(a.number);
    return desc ? -order : order;
  });
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(Math.max(1, params.page), pages);
  return quotationListSchema.parse({
    count: rows.length,
    next: page < pages ? `/api/sales/quotations/?page=${page + 1}` : null,
    previous: page > 1 ? `/api/sales/quotations/?page=${page - 1}` : null,
    results: clone(rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)),
    status_counts,
  });
}

export async function getQuotationSummary() {
  await delay();
  const today = dubaiToday();
  const quotes = latestQuotes();
  const open = quotes.filter((q) => ["draft", "pending_approval", "approved", "sent"].includes(q.status));
  const recent = quotes.filter((q) => daysBetween(q.date, today) <= 90);
  const wonCount = recent.filter((q) => q.status === "won").length;
  const decidedCount = wonCount + recent.filter((q) => q.status === "lost").length;
  return quotationSummarySchema.parse({
    openValue: open.reduce((sum, q) => sum + toAedMinor(grandTotal(q), q.exchangeRate), 0),
    openCount: open.length,
    pendingApproval: quotes.filter((q) => q.status === "pending_approval").length,
    winRate: decidedCount ? (wonCount / decidedCount) * 100 : null,
    wonCount,
    decidedCount,
    expiringSoon: quotes.filter((q) => {
      const left = daysBetween(today, q.validUntil);
      return ["pending_approval", "approved", "sent"].includes(q.status) && left >= 0 && left <= EXPIRY_WARNING_DAYS;
    }).length,
  });
}

export async function getQuotation(id: string) {
  await delay();
  return quotationSchema.parse(clone(findQuote(id)));
}

export async function getQuotationRevisions(number: string) {
  await delay();
  return db.quotes
    .filter((q) => q.number === number)
    .sort((a, b) => a.revision - b.revision)
    .map((q) =>
      quotationRevisionSchema.parse({
        id: q.id, revision: q.revision, status: normalize(q).status, date: q.date, currency: q.currency,
        grandTotal: grandTotal(q), createdAt: q.createdAt, createdByName: q.createdByName, isCurrent: !q.supersededBy,
      }),
    );
}

export async function getQuotationLookups() {
  await delay(200);
  return quotationLookupsSchema.parse(clone({ customers, items, termsTemplates, salespeople, exchangeRates }));
}

function assertSubmittable(quote: Pick<Quotation, "lines" | "customerId">) {
  const customer = customers.find((c) => c.id === quote.customerId);
  if (!customer) throw new ApiError(400, "Choose a customer.", "invalid");
  if (customer.status !== "active")
    throw new ApiError(400, `${customer.name} is ${customer.status === "blocked" ? "blocked" : "on hold"}. Quotations for this customer can't be submitted.`, "customer_blocked");
  if (grandTotal(quote) <= 0) throw new ApiError(400, "Grand total must be more than 0 before submitting.", "invalid");
}
function submit(quote: Quotation, user: SessionUser) {
  assertSubmittable(quote);
  const approval = approvalCheck(quote.lines);
  quote.status = approval.required ? "pending_approval" : "approved";
  log(quote, user.name, approval.required ? "Submitted for approval" : "Submitted — approved automatically", approval.reasons.join(" ") || undefined);
}

export async function saveQuotation(input: { id?: string; version?: number; form: QuotationForm; submit: boolean; user: SessionUser }) {
  await delay(450);
  let form: QuotationForm;
  try {
    form = quotationFormSchema.parse(input.form);
  } catch (error) {
    throw new ApiError(400, error instanceof ZodError ? error.issues[0]?.message ?? "Invalid quotation." : "Invalid quotation.", "invalid");
  }
  const customer = customers.find((c) => c.id === form.customerId);
  if (!customer) throw new ApiError(400, "Choose a customer.", "invalid");
  let quote: Quotation;
  if (input.id) {
    quote = findQuote(input.id);
    if (quote.version !== input.version)
      throw new ApiError(409, "This quote was changed by someone else. Reload to get the latest version.", "version_conflict");
    if (quote.status !== "draft" || quote.supersededBy)
      throw new ApiError(409, "Only draft quotations can be edited.", "not_editable");
    Object.assign(quote, form, { customerName: customer.name, salespersonName: personName(form.salespersonId) });
    log(quote, input.user.name, "Edited draft");
  } else {
    const now = new Date().toISOString();
    quote = {
      ...form,
      id: nextId("q"),
      number: `QT-2026-${String(db.nextNumber++).padStart(4, "0")}`,
      revision: 0,
      status: "draft",
      customerName: customer.name,
      salespersonName: personName(form.salespersonId),
      createdBy: input.user.id,
      createdByName: input.user.name,
      createdAt: now,
      updatedAt: now,
      version: 0,
      supersededBy: null,
      lostReason: null,
      salesOrderRef: null,
      salesOrderId: null,
      activity: [],
    };
    log(quote, input.user.name, "Created quotation");
    db.quotes.unshift(quote);
  }
  if (input.submit) submit(quote, input.user);
  touch(quote);
  return quotationSchema.parse(clone(quote));
}

function copyAsNew(source: Quotation, user: SessionUser, overrides: Partial<Quotation>): Quotation {
  const today = dubaiToday();
  const now = new Date().toISOString();
  return {
    ...clone(source),
    id: nextId("q"),
    status: "draft",
    date: today,
    validUntil: addDays(today, QUOTE_VALIDITY_DAYS),
    createdBy: user.id,
    createdByName: user.name,
    createdAt: now,
    updatedAt: now,
    version: 1,
    supersededBy: null,
    lostReason: null,
    salesOrderRef: null,
    salesOrderId: null,
    activity: [],
    ...overrides,
  };
}

export async function quotationAction(
  id: string,
  input: { action: ServerQuotationAction; user: SessionUser; reason?: LostReason; note?: string },
) {
  await delay(400);
  const quote = findQuote(id);
  const { action, user } = input;
  if (!quotationActions(quote, user, dubaiToday()).has(action))
    throw new ApiError(403, "This action isn't available for the quotation's current status or your role.", "forbidden");
  let result = quote;
  switch (action) {
    case "submit":
      submit(quote, user);
      break;
    case "approve":
      quote.status = "approved";
      log(quote, user.name, "Approved", input.note);
      break;
    case "reject":
      if (!input.note?.trim()) throw new ApiError(400, "Add a reason for rejecting.", "invalid");
      quote.status = "draft";
      log(quote, user.name, "Rejected — returned to draft", input.note);
      break;
    case "send":
      quote.status = "sent";
      log(quote, user.name, "Marked as sent");
      break;
    case "won":
      quote.status = "won";
      log(quote, user.name, "Marked as won");
      break;
    case "lost":
      if (!input.reason) throw new ApiError(400, "Choose a reason.", "invalid");
      if (input.reason === "Other" && !input.note?.trim()) throw new ApiError(400, "Add a note for “Other”.", "invalid");
      quote.status = "lost";
      quote.lostReason = { reason: input.reason, note: input.note?.trim() ?? "" };
      log(quote, user.name, "Marked as lost", [input.reason, input.note?.trim()].filter(Boolean).join(" — "));
      break;
    case "convert":
      throw new ApiError(400, "Convert quotations from Customer Orders → New order.", "use_sales_orders");
    case "revise": {
      const revision = Math.max(...db.quotes.filter((q) => q.number === quote.number).map((q) => q.revision)) + 1;
      result = copyAsNew(quote, user, { revision, number: quote.number });
      log(result, user.name, `Revision ${revision} created from Rev ${quote.revision}`);
      quote.supersededBy = result.id;
      log(quote, user.name, `Superseded by Rev ${revision}`);
      db.quotes.unshift(result);
      break;
    }
    case "duplicate":
      result = copyAsNew(quote, user, {
        revision: 0,
        number: `QT-2026-${String(db.nextNumber++).padStart(4, "0")}`,
        lines: quote.lines.map((line) => ({ ...line, id: nextId("l") })),
      });
      log(result, user.name, `Duplicated from ${quote.number} Rev ${quote.revision}`);
      db.quotes.unshift(result);
      break;
  }
  touch(quote);
  return quotationSchema.parse(clone(result));
}

/** Raw read for other mock modules (no delay). */
export const peekQuotation = (id: string) => quotationSchema.parse(clone(findQuote(id)));
/** The newest revision of the quotation that this id belongs to. */
export function latestRevisionOf(id: string) {
  const quote = findQuote(id);
  return normalize(
    db.quotes.filter((q) => q.number === quote.number).sort((a, b) => b.revision - a.revision)[0],
  );
}
export async function getLatestQuotationRevision(id: string) {
  await delay(150);
  const latest = latestRevisionOf(id);
  return { id: latest.id, number: latest.number, revision: latest.revision };
}
/** Checks a quote can become a sales order and returns its latest revision. */
export function convertibleQuotation(id: string) {
  const latest = latestRevisionOf(id);
  const name = `${latest.number} Rev ${latest.revision}`;
  if (latest.salesOrderId)
    throw new ApiError(409, `${name} was already converted to ${latest.salesOrderRef}.`, "already_converted", {
      salesOrderId: latest.salesOrderId,
      salesOrderRef: latest.salesOrderRef,
    });
  if (!["approved", "sent", "won"].includes(latest.status))
    throw new ApiError(400, `Only approved, sent or won quotations can be converted. ${name} is ${latest.status.replace("_", " ")}.`, "not_convertible");
  if (latest.status !== "won" && latest.validUntil < dubaiToday())
    throw new ApiError(400, `${name} has expired. Revise it before converting.`, "not_convertible");
  return quotationSchema.parse(clone(latest));
}
export async function getQuotationForConversion(id: string) {
  await delay();
  return convertibleQuotation(id);
}
/** Marks the quote Won and stores the sales order link on it. */
export function linkQuotationToSalesOrder(quoteId: string, order: { id: string; number: string }, userName: string) {
  const quote = findQuote(quoteId);
  quote.salesOrderId = order.id;
  quote.salesOrderRef = order.number;
  quote.status = "won";
  log(quote, userName, `Converted to sales order ${order.number}`);
  touch(quote);
}

/** Dev only: bumps the version as if another user saved the quote. */
export async function simulateExternalEdit(id: string) {
  await delay(150);
  const quote = findQuote(id);
  log(quote, "Sara Nasser", "Edited draft (simulated concurrent edit)");
  touch(quote);
}
