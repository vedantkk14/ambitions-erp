import { useCallback, useEffect, useMemo, useState } from "react";
import { ClassificationFields } from "../../components/masters/SalesClassification";
import { ArrowLeft, Check, CheckCircle2, Paperclip, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/ui/button";
import { Modal } from "../../components/ui/dialog";
import { Combobox } from "../../components/ui/combobox";
import { LineItemsEditor, type LineLock } from "../../components/sales/LineItemsEditor";
import { Banner, CostMarginPanel, Field, TotalsList } from "../../components/sales/ui";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { toast } from "../../components/ui/toast";
import {
  useAmendSalesOrder,
  useAvailability,
  useLatestQuotationRevision,
  useLpoDuplicates,
  useQuotationPrefill,
  useSalesOrder,
  useSalesOrderLookups,
  useSaveSalesOrder,
} from "../../hooks/useSalesOrders";
import { ApiError, simulateExternalEdit, simulateStockChange } from "../../api/salesOrders";
import { useSession, type SessionUser } from "../../lib/permissions";
import { confirmLeave, go, setLeaveGuard } from "../../lib/route";
import { addDays, dateTime, dubaiToday, money, quantity } from "../../lib/formatters";
import { DEFAULT_VAT_PCT, documentTotals, toMinor } from "../../lib/salesMath";
import { APPROVAL_RULES } from "../../lib/quotationMath";
import { creditCheck, salesOrderActions } from "../../lib/salesOrderRules";
import { uid } from "../../lib/utils";
import { type Currency, type Quotation, type QuotationLine } from "../../types/quotation";
import { useCurrencyCodes } from "../../hooks/useMasters";
import {
  fulfilmentLabels,
  fulfilmentTypes,
  salesOrderFormSchema,
  salesOrderStatusLabels,
  type OrderCustomer,
  type SalesOrder,
  type SalesOrderForm,
  type SalesOrderLine,
  type SalesOrderLookups,
} from "../../types/salesOrder";
import { base, SalesOrderStatusBadge } from "./shared";

type Errors = Record<string, string>;
type Mode = "new" | "edit" | "amend";
const DEFAULT_LEAD_DAYS = 14;
const fieldId = (path: string) => `sof-${path.replace(/\./g, "-")}`;

function newLine(section: QuotationLine["section"]): SalesOrderLine {
  return {
    id: uid("line"), itemId: null, description: "", specification: "", section, uom: "", uomId: null, qty: 1, unitPrice: 0,
    discountPct: 0, vatPct: DEFAULT_VAT_PCT, unitCost: 0, fulfilment: "stock", reserved: 0, produced: 0, dispatched: 0, invoiced: 0,
  };
}
function blankForm(user: SessionUser, lookups: SalesOrderLookups): SalesOrderForm {
  const today = dubaiToday();
  return {
    customerId: "", contactId: null, lpoNumber: "", lpoDate: "", lpoAttachment: null, projectName: "", sectorId: null, jobTypeId: null, scopeOfWorkId: null, siteAddress: "",
    orderDate: today, deliveryDate: addDays(today, DEFAULT_LEAD_DAYS),
    salespersonId: lookups.salespeople.some((p) => p.id === user.id) ? user.id : "",
    currency: "AED", exchangeRate: 1, paymentTerms: "", advanceType: "percent", advanceValue: 0, notes: "",
    useSections: false, lines: [newLine(null)], attachments: [], quotationId: null, quotationNumber: null, quotationRevision: null,
  };
}
function formFromQuote(quote: Quotation, lines: SalesOrderLine[], lookups: SalesOrderLookups): SalesOrderForm {
  const today = dubaiToday();
  const customer = lookups.customers.find((c) => c.id === quote.customerId);
  return {
    customerId: quote.customerId, contactId: quote.contactId, lpoNumber: "", lpoDate: "", lpoAttachment: null,
    projectName: quote.projectName, sectorId: quote.sectorId ?? null, jobTypeId: quote.jobTypeId ?? null,
    scopeOfWorkId: quote.scopeOfWorkId ?? null, siteAddress: customer?.siteAddresses[0] ?? quote.siteLocation,
    orderDate: today, deliveryDate: addDays(today, DEFAULT_LEAD_DAYS), salespersonId: quote.salespersonId,
    currency: quote.currency, exchangeRate: quote.exchangeRate, paymentTerms: quote.paymentTerms,
    advanceType: "percent", advanceValue: 0, notes: "", useSections: quote.useSections, lines, attachments: [],
    quotationId: quote.id, quotationNumber: quote.number, quotationRevision: quote.revision,
  };
}
function formFromOrder(o: SalesOrder): SalesOrderForm {
  return {
    customerId: o.customerId, contactId: o.contactId, lpoNumber: o.lpoNumber, lpoDate: o.lpoDate, lpoAttachment: o.lpoAttachment,
    projectName: o.projectName, sectorId: o.sectorId, jobTypeId: o.jobTypeId, scopeOfWorkId: o.scopeOfWorkId,
    siteAddress: o.siteAddress, orderDate: o.orderDate, deliveryDate: o.deliveryDate,
    salespersonId: o.salespersonId, currency: o.currency, exchangeRate: o.exchangeRate, paymentTerms: o.paymentTerms,
    advanceType: o.advanceType, advanceValue: o.advanceValue, notes: o.notes, useSections: o.useSections, lines: o.lines,
    attachments: o.attachments, quotationId: o.quotationId, quotationNumber: o.quotationNumber, quotationRevision: o.quotationRevision,
  };
}

interface StoredDraft {
  savedAt: string;
  form: SalesOrderForm;
}
function readDraft(key: string): StoredDraft | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as StoredDraft) : null;
  } catch {
    return null;
  }
}
function writeDraft(key: string, form: SalesOrderForm) {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: new Date().toISOString(), form }));
  } catch {
    /* Autosave is best effort. */
  }
}
function clearDraft(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* Nothing to clear. */
  }
}

function Message({ title, action }: { title: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="dashboard-card">
      <DataState title={title} />
      <div className="-mt-6 flex justify-center pb-4">
        <Button variant="outline" className="h-11" onClick={action?.onClick ?? (() => go(base))}>
          {action?.label ?? "Back to orders"}
        </Button>
      </div>
    </div>
  );
}

/** New order (blank or from ?quote=), draft edit (/edit) or amendment (/amend). */
export function SalesOrderFormPage({ id, mode, quoteId }: { id?: string; mode: Mode; quoteId?: string }) {
  const session = useSession();
  const lookups = useSalesOrderLookups();
  const existing = useSalesOrder(id);
  const prefill = useQuotationPrefill(mode === "new" ? quoteId : undefined);
  const [reloadToken, setReloadToken] = useState(0);
  if (lookups.isPending || (id && existing.isPending) || (quoteId && mode === "new" && prefill.isPending))
    return (
      <div className="quote-form-layout">
        <CardSkeleton className="!min-h-[420px]" />
        <CardSkeleton className="hidden xl:block" />
      </div>
    );
  if (prefill.isError) {
    const error = prefill.error;
    if (error instanceof ApiError && error.code === "already_converted") {
      const details = error.details as { salesOrderId?: string } | undefined;
      return <Message title={error.message} action={details?.salesOrderId ? { label: "Open the existing order", onClick: () => go(`${base}/${details.salesOrderId}`) } : undefined} />;
    }
    if (error instanceof ApiError && error.code === "not_convertible")
      return <Message title={error.message} action={{ label: "Open quotation", onClick: () => go(`crm/quotations/${quoteId}`) }} />;
    return (
      <div className="dashboard-card">
        <DataState error onRetry={() => prefill.refetch()} />
      </div>
    );
  }
  if (lookups.isError || existing.isError)
    return (
      <div className="dashboard-card">
        <DataState
          error
          title={existing.error instanceof ApiError && existing.error.status === 404 ? "This order doesn't exist." : undefined}
          onRetry={() => (lookups.isError ? lookups.refetch() : existing.refetch())}
        />
      </div>
    );
  const order = existing.data;
  if (mode === "new" && !session.can("salesOrder.create")) return <Message title="Your role can't create customer orders." />;
  if (order && mode === "edit" && order.status !== "draft")
    return <Message title={`Only draft orders can be edited. ${order.number} is ${salesOrderStatusLabels[order.status].toLowerCase()}; amend it instead.`} action={{ label: "Open order", onClick: () => go(`${base}/${order.id}`) }} />;
  if (order && mode === "amend" && !salesOrderActions(order, session.user).has("amend"))
    return <Message title={`${order.number} can't be amended in its current status or with your role.`} action={{ label: "Open order", onClick: () => go(`${base}/${order.id}`) }} />;
  return (
    <SalesOrderEditor
      key={`${id ?? quoteId ?? "new"}:${mode}:${reloadToken}`}
      mode={mode}
      lookups={lookups.data}
      order={order}
      initialForm={
        order ? formFromOrder(order) : prefill.data ? formFromQuote(prefill.data.quote, prefill.data.lines, lookups.data) : blankForm(session.user, lookups.data)
      }
      onReload={async () => {
        if (id) await existing.refetch();
        setReloadToken((token) => token + 1);
      }}
    />
  );
}

interface AvailabilityChange {
  itemId: string;
  name: string;
  qty: number;
  before: number | null;
  now: number | null;
}

function SalesOrderEditor({
  mode,
  lookups,
  order,
  initialForm,
  onReload,
}: {
  mode: Mode;
  lookups: SalesOrderLookups;
  order?: SalesOrder;
  initialForm: SalesOrderForm;
  onReload: () => Promise<void>;
}) {
  const session = useSession();
  const client = useQueryClient();
  const storageKey = `ambitions-so-draft:${mode}:${order?.id ?? initialForm.quotationId ?? "new"}`;
  const [initial] = useState(initialForm);
  const [form, setForm] = useState(initial);
  const currencyCodes = useCurrencyCodes(form.currency);
  const [errors, setErrors] = useState<Errors>({});
  const [conflict, setConflict] = useState(false);
  const [reason, setReason] = useState("");
  const [changed, setChanged] = useState<AvailabilityChange[] | null>(null);
  const [revised, setRevised] = useState<{ id: string; revision: number } | null>(null);
  const [restore, setRestore] = useState(() => {
    const stored = readDraft(storageKey);
    return stored && JSON.stringify(stored.form) !== JSON.stringify(initial) ? stored : null;
  });
  const save = useSaveSalesOrder();
  const amend = useAmendSalesOrder();
  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(initial), [form, initial]);
  const totals = useMemo(() => documentTotals(form.lines), [form.lines]);
  const customer: OrderCustomer | undefined = lookups.customers.find((c) => c.id === form.customerId);
  const canViewCost = session.can("salesOrder.view_cost");
  const canConfirm = session.can("salesOrder.confirm") && mode !== "amend";
  const amending = mode === "amend";

  // Stock: the first figures seen are the snapshot that Confirm is checked against.
  const itemIds = form.lines.map((line) => line.itemId).filter((v): v is string => !!v);
  const availability = useAvailability(itemIds, order?.id);
  const [snapshot, setSnapshot] = useState<Record<string, number | null>>({});
  useEffect(() => {
    const data = availability.data;
    if (!data) return;
    setSnapshot((current) => {
      const missing = Object.keys(data).filter((key) => !(key in current));
      return missing.length ? { ...current, ...Object.fromEntries(missing.map((key) => [key, data[key]])) } : current;
    });
  }, [availability.data]);

  // Duplicate LPO for the same customer (debounced).
  const [lpoQuery, setLpoQuery] = useState(form.lpoNumber);
  useEffect(() => {
    const timer = setTimeout(() => setLpoQuery(form.lpoNumber), 400);
    return () => clearTimeout(timer);
  }, [form.lpoNumber]);
  const duplicates = useLpoDuplicates(form.customerId, lpoQuery, order?.id);

  // A newer quotation revision while converting.
  const latest = useLatestQuotationRevision(mode === "new" ? form.quotationId : null);
  const newerRevision =
    revised ?? (latest.data && form.quotationRevision !== null && latest.data.revision > form.quotationRevision ? latest.data : null);

  useEffect(() => {
    setLeaveGuard(dirty ? "You have unsaved changes to this order. Leave without saving?" : null);
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => () => setLeaveGuard(null), []);
  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => writeDraft(storageKey, form), 800);
    return () => clearTimeout(timer);
  }, [form, dirty, storageKey]);

  const clearErrors = useCallback((...paths: string[]) => {
    setErrors((current) => {
      if (!paths.some((path) => path in current)) return current;
      const next = { ...current };
      paths.forEach((path) => delete next[path]);
      return next;
    });
  }, []);
  const set = <K extends keyof SalesOrderForm>(key: K, value: SalesOrderForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    clearErrors(key);
  };
  const pickCustomer = (next: OrderCustomer) => {
    setForm((current) => ({
      ...current,
      customerId: next.id,
      contactId: next.contacts[0]?.id ?? null,
      paymentTerms: next.paymentTerms,
      siteAddress: next.siteAddresses[0] ?? "",
    }));
    clearErrors("customerId", "lpoNumber");
  };
  const changeCurrency = (currency: Currency) => {
    setForm((current) => ({
      ...current,
      currency,
      exchangeRate: currency === "AED" ? 1 : lookups.exchangeRates[currency] ?? 1,
      lines: current.lines.map((line) => ({ ...line, vatPct: currency === "AED" ? DEFAULT_VAT_PCT : line.vatPct })),
    }));
    clearErrors("exchangeRate");
  };
  const toggleSections = (on: boolean) =>
    setForm((current) => ({ ...current, useSections: on, lines: current.lines.map((line) => ({ ...line, section: on ? (line.section ?? "Supply") : null })) }));
  const setLineFulfilment = (lineId: string, fulfilment: SalesOrderLine["fulfilment"]) =>
    setForm((current) => ({ ...current, lines: current.lines.map((line) => (line.id === lineId ? { ...line, fulfilment } : line)) }));

  const lineLock = (line: SalesOrderLine): LineLock => {
    if (!amending) return {};
    return {
      minQty: line.dispatched > 0 ? line.dispatched : undefined,
      priceLocked: line.invoiced > 0,
      deleteLocked: line.dispatched > 0 ? "Already dispatched" : line.reserved > 0 ? "Stock is reserved for this line" : null,
    };
  };

  const government = customer?.type === "government";
  const advanceMinor = form.advanceType === "amount" ? toMinor(Number.isFinite(form.advanceValue) ? form.advanceValue : 0) : 0;
  const credit = customer ? creditCheck(customer, totals.total, form.exchangeRate || 1) : null;
  const deliveryPast = !!form.deliveryDate && form.deliveryDate < dubaiToday();

  function validate(confirming: boolean): SalesOrderForm | null {
    const result = salesOrderFormSchema.safeParse(form);
    const next: Errors = {};
    if (!result.success)
      for (const issue of result.error.issues) {
        const key = issue.path.join(".");
        next[key] ??= issue.message;
      }
    if (form.advanceType === "amount" && advanceMinor > totals.total)
      next.advanceValue ??= "The advance can't be more than the grand total.";
    if (amending) {
      if (!reason.trim()) next.amendReason = "Add a reason for the amendment.";
      form.lines.forEach((line, index) => {
        if (line.qty < line.dispatched) next[`lines.${index}.qty`] ??= `Can't go below the ${quantity(line.dispatched)} already dispatched.`;
      });
    }
    if (confirming) {
      if (totals.total <= 0) next.grandTotal = "Grand total must be more than 0 to confirm.";
      if (customer && customer.status !== "active")
        next.customerId = `${customer.name} is ${customer.status === "blocked" ? "blocked" : "on hold"}. Save a draft instead; confirming is blocked.`;
      if (government && !form.lpoNumber.trim()) next.lpoNumber = "Government customers need an LPO number before the order is confirmed.";
    }
    setErrors(next);
    if (Object.keys(next).length) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return null;
    }
    return result.success ? result.data : null;
  }

  const busy = save.isPending || amend.isPending;
  function finish(saved: SalesOrder, title: string) {
    clearDraft(storageKey);
    setLeaveGuard(null);
    toast({ title, description: `${saved.number} · ${salesOrderStatusLabels[saved.status]}`, tone: saved.status === "on_hold_credit" ? "error" : undefined });
    go(`${base}/${saved.id}`);
  }
  function onError(error: Error) {
    if (error instanceof ApiError && error.code === "version_conflict") return setConflict(true);
    if (error instanceof ApiError && error.code === "availability_changed") return setChanged(error.details as AvailabilityChange[]);
    if (error instanceof ApiError && error.code === "quotation_revised") {
      const details = error.details as { quotationId: string; revision: number };
      setRevised({ id: details.quotationId, revision: details.revision });
      return;
    }
    if (error instanceof ApiError && error.code === "lpo_required") setErrors((e) => ({ ...e, lpoNumber: error.message }));
    toast({ title: "Couldn't save the order", description: error.message, tone: "error" });
  }

  function handleSave(confirming: boolean, skipStockCheck = false) {
    if (busy) return;
    const data = validate(confirming);
    if (!data) return;
    if (amending && order) {
      amend.mutate({ id: order.id, version: order.version, form: data, reason: reason.trim(), user: session.user }, { onSuccess: (saved) => finish(saved, "Order amended"), onError });
      return;
    }
    save.mutate(
      {
        id: order?.id,
        version: order?.version,
        form: data,
        confirm: confirming,
        availabilitySnapshot: confirming && !skipStockCheck ? snapshot : undefined,
        user: session.user,
      },
      {
        onSuccess: (saved) =>
          finish(
            saved,
            !confirming
              ? "Draft saved"
              : saved.status === "on_hold_credit"
                ? "Confirmed · on credit hold"
                : saved.status === "awaiting_advance"
                  ? "Confirmed · awaiting advance"
                  : "Order confirmed",
          ),
        onError,
      },
    );
  }
  function handleCancel() {
    if (!confirmLeave()) return;
    clearDraft(storageKey);
    go(order ? `${base}/${order.id}` : form.quotationId ? `crm/quotations/${form.quotationId}` : base);
  }
  function acceptNewStock() {
    if (!changed) return;
    setSnapshot((current) => ({ ...current, ...Object.fromEntries(changed.map((c) => [c.itemId, c.now])) }));
    setChanged(null);
    void client.invalidateQueries({ queryKey: ["sales-orders", "availability"] });
  }

  const err = (path: string) => errors[path];
  const a11y = (path: string) => ({
    id: fieldId(path),
    "aria-invalid": errors[path] ? true : undefined,
    "aria-describedby": errors[path] ? `${fieldId(path)}-error` : undefined,
  });
  const num = (value: string) => (value === "" ? Number.NaN : Number(value));
  const show = (value: number) => (Number.isFinite(value) ? value : "");
  const siteOptions = customer ? [...new Set([...customer.siteAddresses, ...(form.siteAddress ? [form.siteAddress] : [])])] : [];
  const firstStocked = itemIds.find((itemId) => availability.data?.[itemId] != null);

  const title = mode === "amend" ? "Amend order" : mode === "edit" ? "Edit draft" : form.quotationId ? "Convert quotation" : "New customer order";
  const primaryLabel = amending ? "Save amendment" : "Confirm order";

  return (
    <div className="space-y-5">
      <div className="dashboard-card flex flex-wrap items-center justify-between gap-4 !py-5">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" size="icon" aria-label="Back" onClick={handleCancel}>
            <ArrowLeft size={18} />
          </Button>
          <div className="min-w-0">
            <p className="eyebrow text-muted-foreground">{title}</p>
            <h2 className="mt-1 truncate text-lg font-semibold tracking-tight">
              {order ? order.number : form.quotationNumber ? `From ${form.quotationNumber} · Rev ${form.quotationRevision}` : "Untitled order"}
            </h2>
          </div>
          {order && <SalesOrderStatusBadge status={order.status} />}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {dirty ? "Unsaved changes · autosaved on this device" : "All changes saved"}
          {import.meta.env.DEV && firstStocked && !amending && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                simulateStockChange(firstStocked, -10);
                toast({ title: "Simulated a stock movement", description: "10 units left the store. Confirm now to see the check." });
              }}
            >
              Simulate stock change
            </Button>
          )}
          {import.meta.env.DEV && order && (
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await simulateExternalEdit(order.id);
                toast({ title: "Simulated an edit by another user", description: "Save now to see the conflict message." });
              }}
            >
              Simulate concurrent edit
            </Button>
          )}
        </div>
      </div>

      {restore && (
        <Banner
          title="Unsaved changes were found on this device."
          action={
            <div className="flex shrink-0 gap-2">
              <Button size="sm" onClick={() => { setForm(restore.form); setRestore(null); }}>Restore</Button>
              <Button size="sm" variant="ghost" onClick={() => { clearDraft(storageKey); setRestore(null); }}>Discard</Button>
            </div>
          }
        >
          Autosaved {dateTime(restore.savedAt)}.
        </Banner>
      )}
      {conflict && (
        <Banner tone="warning" title="This order was changed by someone else, reload." action={<Button size="sm" onClick={() => void onReload()}>Reload</Button>}>
          Reloading gets the latest version. Your edits stay saved on this device, so you can restore them after reloading.
        </Banner>
      )}
      {newerRevision && form.quotationNumber && (
        <Banner
          tone="warning"
          title={`${form.quotationNumber} has a newer revision (Rev ${newerRevision.revision}).`}
          action={
            <Button size="sm" onClick={() => { if (!confirmLeave()) return; clearDraft(storageKey); setLeaveGuard(null); go(`${base}/new?quote=${newerRevision.id}`); }}>
              Reload from Rev {newerRevision.revision}
            </Button>
          }
        >
          This order was filled from Rev {form.quotationRevision}. Reload to use the latest lines and prices.
        </Banner>
      )}
      {amending && (
        <Banner title="Amendments are logged with the old and new values.">
          Currency and exchange rate are locked. Quantities can't go below what's dispatched, invoiced lines keep their price, and lines with stock reserved or dispatched can't be removed.
        </Banner>
      )}

      <div className="quote-form-layout">
        <div className="min-w-0 space-y-5">
          <section className="dashboard-card" aria-labelledby="sof-customer-title">
            <h2 id="sof-customer-title" className="mb-5 text-sm font-semibold">Customer & LPO</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Customer" htmlFor={fieldId("customerId")} error={err("customerId")} className="sm:col-span-2">
                <Combobox
                  id={fieldId("customerId")}
                  items={lookups.customers}
                  value={form.customerId || null}
                  getKey={(c) => c.id}
                  getLabel={(c) => c.name}
                  getSearchText={(c) => `${c.name} ${c.city} ${c.country} ${c.trn ?? ""}`}
                  renderItem={(c) => (
                    <>
                      <span className="flex items-center gap-2 font-medium">
                        <span className="truncate">{c.name}</span>
                        {c.type === "government" && <span className="status-badge bg-muted text-muted-foreground">Government</span>}
                        {c.status !== "active" && <span className="status-badge status-delayed">{c.status === "blocked" ? "Blocked" : "On hold"}</span>}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{c.city}, {c.country} · TRN {c.trn ?? "missing"} · {c.paymentTerms}</span>
                    </>
                  )}
                  onChange={pickCustomer}
                  placeholder="Search customers…"
                  invalid={!!err("customerId")}
                  describedBy={err("customerId") ? `${fieldId("customerId")}-error` : undefined}
                  disabled={amending || !!form.quotationId}
                />
              </Field>
              {customer && (
                <div className="space-y-3 sm:col-span-2">
                  <dl className="grid gap-x-6 gap-y-1 rounded-2xl bg-muted/60 px-4 py-3 text-xs sm:grid-cols-2">
                    <div className="flex gap-2"><dt className="text-muted-foreground">TRN</dt><dd className="font-medium">{customer.trn ?? "Not on file"}</dd></div>
                    <div className="flex gap-2"><dt className="text-muted-foreground">Type</dt><dd className="font-medium">{customer.type === "government" ? "Government" : "Private"}</dd></div>
                    <div className="flex gap-2"><dt className="text-muted-foreground">Credit limit</dt><dd className="q-amount font-medium">{money(customer.creditLimit, "AED")}</dd></div>
                    <div className="flex gap-2"><dt className="text-muted-foreground">Outstanding</dt><dd className="q-amount font-medium">{money(customer.outstanding, "AED")}</dd></div>
                    {customer.overdue > 0 && (
                      <div className="flex gap-2"><dt className="text-muted-foreground">Overdue</dt><dd className="q-amount font-medium text-accent">{money(customer.overdue, "AED")}</dd></div>
                    )}
                  </dl>
                  {customer.status !== "active" && (
                    <Banner tone="warning" title={`${customer.name} is ${customer.status === "blocked" ? "blocked" : "on hold"}.`}>
                      You can save a draft, but confirming is blocked until accounts releases the customer.
                    </Banner>
                  )}
                  {!customer.trn && <Banner title="This customer has no TRN on file.">Check it before a tax invoice is issued.</Banner>}
                  {credit?.hold && !amending && (
                    <Banner tone="warning" title="Confirming will put this order on credit hold.">
                      {credit.reasons.join(" ")} Finance has to release it before production and dispatch.
                    </Banner>
                  )}
                </div>
              )}
              {form.quotationId && (
                <p className="text-xs text-muted-foreground sm:col-span-2">
                  From quotation{" "}
                  <button type="button" className="order-link" onClick={() => go(`crm/quotations/${form.quotationId}`)}>
                    {form.quotationNumber} Rev {form.quotationRevision}
                  </button>
                  . The customer and currency come from the quote.
                </p>
              )}
              <Field label="Contact" htmlFor={fieldId("contactId")}>
                <select {...a11y("contactId")} className="q-input" value={form.contactId ?? ""} disabled={!customer?.contacts.length} onChange={(event) => set("contactId", event.target.value || null)}>
                  {!customer && <option value="">Choose a customer first</option>}
                  {customer && !customer.contacts.length && <option value="">No contacts</option>}
                  {customer?.contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}
                </select>
              </Field>
              <Field label="Salesperson" htmlFor={fieldId("salespersonId")} error={err("salespersonId")}>
                <select {...a11y("salespersonId")} className="q-input" value={form.salespersonId} onChange={(event) => set("salespersonId", event.target.value)}>
                  <option value="">Choose…</option>
                  {lookups.salespeople.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                </select>
              </Field>
              <Field
                label={government ? "LPO no. (required to confirm)" : "LPO no."}
                htmlFor={fieldId("lpoNumber")}
                error={err("lpoNumber")}
                hint={!form.lpoNumber.trim() && customer ? (government ? "Government customers need an LPO before confirming." : "No LPO yet. You can still confirm.") : undefined}
              >
                <input {...a11y("lpoNumber")} className="q-input" value={form.lpoNumber} onChange={(event) => set("lpoNumber", event.target.value)} placeholder="e.g. LPO-2026-0412" />
              </Field>
              <Field label="LPO date" htmlFor={fieldId("lpoDate")} error={err("lpoDate")}>
                <input {...a11y("lpoDate")} type="date" className="q-input" value={form.lpoDate} onChange={(event) => set("lpoDate", event.target.value)} />
              </Field>
              {duplicates.data && duplicates.data.length > 0 && (
                <div className="sm:col-span-2">
                  <Banner tone="warning" title={`LPO ${form.lpoNumber.trim()} is already on another order for this customer.`}>
                    <span className="flex flex-wrap gap-x-3 gap-y-1">
                      {duplicates.data.map((dup) => (
                        <button key={dup.id} type="button" className="order-link" onClick={() => { if (confirmLeave()) go(`${base}/${dup.id}`); }}>
                          {dup.number} · {salesOrderStatusLabels[dup.status]}
                        </button>
                      ))}
                    </span>
                  </Banner>
                </div>
              )}
              <div className="q-field sm:col-span-2">
                <span className="q-field-label">LPO copy</span>
                {form.lpoAttachment ? (
                  <div className="flex items-center gap-3 rounded-xl border border-border py-1 pl-3 pr-1 text-sm">
                    <Paperclip size={14} className="shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{form.lpoAttachment.name}</span>
                    <Button variant="ghost" size="icon" aria-label={`Remove ${form.lpoAttachment.name}`} onClick={() => set("lpoAttachment", null)}>
                      <X size={14} />
                    </Button>
                  </div>
                ) : (
                  <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground hover:bg-muted/50">
                    <Paperclip size={15} />
                    Attach LPO (PDF or image)
                    <input
                      type="file"
                      accept=".pdf,image/*"
                      className="sr-only"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) set("lpoAttachment", { id: uid("file"), name: file.name, size: file.size });
                        event.target.value = "";
                      }}
                    />
                  </label>
                )}
              </div>
            </div>
          </section>

          <section className="dashboard-card" aria-labelledby="sof-delivery-title">
            <h2 id="sof-delivery-title" className="mb-5 text-sm font-semibold">Project, delivery & payment</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Project name" htmlFor={fieldId("projectName")}>
                <input {...a11y("projectName")} className="q-input" value={form.projectName} onChange={(event) => set("projectName", event.target.value)} placeholder="e.g. DIP Phase 3 perimeter" />
              </Field>
              <ClassificationFields idPrefix="sof" form={form} set={(field, value) => set(field, value)} />
              <Field label="Delivery site" htmlFor={fieldId("siteAddress")}>
                {siteOptions.length ? (
                  <select {...a11y("siteAddress")} className="q-input" value={form.siteAddress} onChange={(event) => set("siteAddress", event.target.value)}>
                    <option value="">Choose a site…</option>
                    {siteOptions.map((site) => <option key={site} value={site}>{site}</option>)}
                  </select>
                ) : (
                  <input {...a11y("siteAddress")} className="q-input" value={form.siteAddress} onChange={(event) => set("siteAddress", event.target.value)} placeholder={customer ? "No sites on file; type the address" : "Choose a customer first"} />
                )}
              </Field>
              <Field label="Order date" htmlFor={fieldId("orderDate")} error={err("orderDate")}>
                <input {...a11y("orderDate")} type="date" className="q-input" value={form.orderDate} onChange={(event) => { set("orderDate", event.target.value); clearErrors("deliveryDate"); }} />
              </Field>
              <Field label="Delivery date" htmlFor={fieldId("deliveryDate")} error={err("deliveryDate")} hint={deliveryPast ? "This date is in the past." : undefined}>
                <input {...a11y("deliveryDate")} type="date" className="q-input" min={form.orderDate || undefined} value={form.deliveryDate} onChange={(event) => set("deliveryDate", event.target.value)} />
              </Field>
              <Field label="Currency" htmlFor={fieldId("currency")} hint={amending || form.quotationId ? "Locked to the quotation or confirmed order." : form.currency !== "AED" ? "Changing currency doesn't convert prices already entered." : undefined}>
                <select {...a11y("currency")} className="q-input" value={form.currency} disabled={amending || !!form.quotationId} onChange={(event) => changeCurrency(event.target.value as Currency)}>
                  {currencyCodes.map((currency) => <option key={currency}>{currency}</option>)}
                </select>
              </Field>
              {form.currency !== "AED" && (
                <Field label={`Exchange rate (AED per 1 ${form.currency})`} htmlFor={fieldId("exchangeRate")} error={err("exchangeRate")}>
                  <input {...a11y("exchangeRate")} type="number" inputMode="decimal" step="0.0001" min="0" className="q-input q-num" disabled={amending || !!form.quotationId} value={show(form.exchangeRate)} onChange={(event) => set("exchangeRate", num(event.target.value))} />
                </Field>
              )}
              <Field label="Payment terms" htmlFor={fieldId("paymentTerms")}>
                <input {...a11y("paymentTerms")} className="q-input" value={form.paymentTerms} onChange={(event) => set("paymentTerms", event.target.value)} placeholder="e.g. 30 days from invoice" />
              </Field>
              <div className="q-field">
                <label htmlFor={fieldId("advanceValue")}>Advance required</label>
                <div className="flex gap-2">
                  <select aria-label="Advance type" className="q-input !w-28 shrink-0" value={form.advanceType} onChange={(event) => { set("advanceType", event.target.value as SalesOrderForm["advanceType"]); clearErrors("advanceValue"); }}>
                    <option value="percent">%</option>
                    <option value="amount">{form.currency}</option>
                  </select>
                  <input
                    {...a11y("advanceValue")}
                    type="number"
                    inputMode="decimal"
                    step={form.advanceType === "percent" ? "1" : "0.01"}
                    min="0"
                    max={form.advanceType === "percent" ? 100 : undefined}
                    className="q-input q-num"
                    value={show(form.advanceValue)}
                    onChange={(event) => set("advanceValue", num(event.target.value))}
                  />
                </div>
                {err("advanceValue") ? (
                  <p id={`${fieldId("advanceValue")}-error`} className="q-error">{err("advanceValue")}</p>
                ) : form.advanceValue > 0 && form.advanceType === "percent" ? (
                  <p className="q-hint">{money(Math.round((totals.total * form.advanceValue) / 100), form.currency)} before production starts.</p>
                ) : null}
              </div>
              <Field label="Notes" htmlFor={fieldId("notes")} className="sm:col-span-2">
                <textarea {...a11y("notes")} className="q-input" rows={3} value={form.notes} onChange={(event) => set("notes", event.target.value)} />
              </Field>
            </div>
          </section>

          <LineItemsEditor<SalesOrderLine>
            lines={form.lines}
            onLinesChange={(update) => setForm((current) => ({ ...current, lines: update(current.lines) }))}
            createLine={newLine}
            items={lookups.items}
            currency={form.currency}
            exchangeRate={form.exchangeRate}
            useSections={form.useSections}
            onToggleSections={toggleSections}
            errors={errors}
            clearErrors={clearErrors}
            lineLock={lineLock}
            renderExtra={(line) => {
              const free = line.itemId ? availability.data?.[line.itemId] : undefined;
              const stocked = free !== null && free !== undefined;
              const short = stocked && line.fulfilment === "stock" && Number.isFinite(line.qty) && free < line.qty - line.reserved;
              return (
                <div className="flex flex-wrap items-end gap-3">
                  <div className="q-field w-44">
                    <label htmlFor={fieldId(`lines.${line.id}.fulfilment`)}>Fulfilment</label>
                    <select
                      id={fieldId(`lines.${line.id}.fulfilment`)}
                      className="q-input"
                      value={line.fulfilment}
                      disabled={amending && line.dispatched > 0}
                      onChange={(event) => setLineFulfilment(line.id, event.target.value as SalesOrderLine["fulfilment"])}
                    >
                      {fulfilmentTypes.map((type) => <option key={type} value={type}>{fulfilmentLabels[type]}</option>)}
                    </select>
                  </div>
                  <div className="min-h-11 min-w-[140px] text-xs" aria-live="polite">
                    <p className="text-muted-foreground">Available FG</p>
                    <p className={short ? "mt-1 font-medium text-accent" : "mt-1 font-medium tabular-nums"}>
                      {!line.itemId ? "—" : free === undefined ? "Checking…" : free === null ? "Not stocked (service)" : `${quantity(free)} ${line.uom}`}
                    </p>
                  </div>
                  {short && (
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs text-[#957024] dark:text-[#ddbf79]">
                      <span>Only {quantity(free)} free. Make to order?</span>
                      <Button size="sm" variant="outline" onClick={() => setLineFulfilment(line.id, "mto")}>Use Make to order</Button>
                    </div>
                  )}
                  {amending && (line.reserved > 0 || line.dispatched > 0 || line.invoiced > 0) && (
                    <p className="w-full text-[11px] text-muted-foreground">
                      Reserved {quantity(line.reserved)} · Dispatched {quantity(line.dispatched)} · Invoiced {quantity(line.invoiced)}
                    </p>
                  )}
                </div>
              );
            }}
          />

          {canViewCost && (
            <CostMarginPanel
              lines={form.lines}
              totals={totals}
              currency={form.currency}
              minMarginPct={APPROVAL_RULES.minMarginPct}
              onCostChange={(lineId, unitCost) => setForm((current) => ({ ...current, lines: current.lines.map((line) => (line.id === lineId ? { ...line, unitCost } : line)) }))}
            />
          )}

          {amending && (
            <section className="dashboard-card" aria-labelledby="sof-reason-title">
              <h2 id="sof-reason-title" className="mb-4 text-sm font-semibold">Reason for amendment</h2>
              <div className="q-field">
                <label htmlFor={fieldId("amendReason")}>Reason</label>
                <textarea
                  {...a11y("amendReason")}
                  className="q-input"
                  rows={3}
                  value={reason}
                  onChange={(event) => { setReason(event.target.value); clearErrors("amendReason"); }}
                  placeholder="e.g. Customer revised LPO quantity"
                />
                {err("amendReason") && <p id={`${fieldId("amendReason")}-error`} className="q-error">{err("amendReason")}</p>}
              </div>
            </section>
          )}
        </div>

        <aside className="quote-totals dashboard-card" aria-labelledby="sof-totals-title">
          <h2 id="sof-totals-title" className="mb-3 text-sm font-semibold">Totals</h2>
          <TotalsList totals={totals} currency={form.currency} error={err("grandTotal")} />
          {form.quotationId && <p className="mt-3 rounded-2xl bg-muted/60 p-3 text-xs text-muted-foreground">Prices come from {form.quotationNumber} Rev {form.quotationRevision}; totals match the quote exactly unless you change lines.</p>}
          <div className="mt-5 hidden flex-col gap-2 xl:flex">
            {(canConfirm || amending) && (
              <Button className="h-11" disabled={busy || (!amending && customer && customer.status !== "active")} onClick={() => handleSave(true)}>
                <CheckCircle2 size={15} />
                {busy ? "Saving…" : primaryLabel}
              </Button>
            )}
            {!amending && (
              <Button variant="outline" className="h-11" disabled={busy} onClick={() => handleSave(false)}>
                <Check size={15} />
                Save draft
              </Button>
            )}
            <Button variant="ghost" className="h-11" disabled={busy} onClick={handleCancel}>Cancel</Button>
          </div>
          <Button variant="ghost" className="mt-4 h-11 w-full xl:hidden" disabled={busy} onClick={handleCancel}>Cancel</Button>
        </aside>
      </div>

      <div className="quote-mobile-bar">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] text-muted-foreground">Grand total</p>
          <p className="q-amount truncate text-sm font-semibold">{money(totals.total, form.currency)}</p>
        </div>
        {!amending && (
          <Button variant="outline" className="h-11 px-3" disabled={busy} onClick={() => handleSave(false)}>Save draft</Button>
        )}
        {(canConfirm || amending) && (
          <Button className="h-11 px-3" disabled={busy || (!amending && customer && customer.status !== "active")} onClick={() => handleSave(true)}>
            {busy ? "Saving…" : amending ? "Save" : "Confirm"}
          </Button>
        )}
      </div>

      <Modal
        open={!!changed}
        onOpenChange={(open) => !open && setChanged(null)}
        title="Availability changed"
        description="Stock moved since you opened this form. Check the lines before confirming."
      >
        <ul className="divide-y divide-border rounded-xl border border-border text-sm">
          {changed?.map((change) => (
            <li key={change.itemId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-medium">{change.name}</span>
              <span className="tabular-nums text-muted-foreground">
                {change.before === null ? "—" : quantity(change.before)} → <b className={change.now !== null && change.now < change.qty ? "text-accent" : undefined}>{change.now === null ? "—" : quantity(change.now)}</b> free · need {quantity(change.qty)}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">Confirming reserves what's free now. Any shortfall on From-stock lines stays unreserved until stock arrives; switch those lines to Make to order to raise a production request.</p>
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
          <Button variant="outline" className="h-11" onClick={acceptNewStock}>Review lines</Button>
          <Button className="h-11" disabled={busy} onClick={() => { acceptNewStock(); handleSave(true, true); }}>Confirm anyway</Button>
        </div>
      </Modal>
    </div>
  );
}
