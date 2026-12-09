import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClassificationFields } from "../../components/masters/SalesClassification";
import { GeographyFields } from "../../components/masters/QuoteGeography";
import { useCurrencyCodes, useMasterList } from "../../hooks/useMasters";
import { repriceLines } from "../../api/quotationsClient";
import { EnquiryPicker } from "../enquiries/EnquiryPicker";
import { useEnquiryMutations, useEnquiryOptions } from "../../hooks/useEnquiries";
import type { EnquiryOption } from "../../types/enquiry";
import {
  ArrowLeft,
  Check,
  Paperclip,
  Send,
  X,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { Combobox } from "../../components/ui/combobox";
import { LineItemsEditor } from "../../components/sales/LineItemsEditor";
import { CostMarginPanel, TotalsList } from "../../components/sales/ui";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { toast } from "../../components/ui/toast";
import { useQuotation, useQuotationLookups, useSaveQuotation } from "../../hooks/useQuotations";
import { ApiError } from "../../api/quotations";
import { simulateExternalEdit } from "../../api/quotationsClient";
import { useSession, type SessionUser } from "../../lib/permissions";
import { confirmLeave, go, setLeaveGuard, useHashRoute } from "../../lib/route";
import { addDays, dateTime, dubaiToday, money } from "../../lib/formatters";
import {
  approvalCheck,
  APPROVAL_RULES,
  DEFAULT_VAT_PCT,
  QUOTE_VALIDITY_DAYS,
  quoteTotals,
} from "../../lib/quotationMath";
import { uid } from "../../lib/utils";
import {
  priceBases,
  quotationFormSchema,
  type Customer,
  type Quotation,
  type QuotationForm,
  type QuotationLine,
  type QuotationLookups,
} from "../../types/quotation";
import { Banner, Field, QuotationStatusBadge } from "./shared";

type Errors = Record<string, string>;
const base = "crm/quotations";
const fieldId = (path: string) => `qf-${path.replace(/\./g, "-")}`;

function newLine(section: QuotationLine["section"]): QuotationLine {
  return {
    id: uid("line"),
    itemId: null,
    description: "",
    specification: "",
    section,
    uom: "",
    uomId: null,
    qty: 1,
    unitPrice: 0,
    discountPct: 0,
    vatPct: DEFAULT_VAT_PCT,
    unitCost: 0,
  };
}
function blankForm(user: SessionUser, lookups: QuotationLookups): QuotationForm {
  const today = dubaiToday();
  const template = lookups.termsTemplates[0];
  return {
    customerId: "",
    contactId: null,
    projectName: "",
    siteLocation: "",
    enquiryRef: "",
    enquiryId: null,
    sectorId: null,
    jobTypeId: null,
    scopeOfWorkId: null,
    issuingLocationId: null,
    siteCountryId: null,
    siteStateId: null,
    salespersonId: lookups.salespeople.some((p) => p.id === user.id) ? user.id : "",
    date: today,
    validUntil: addDays(today, QUOTE_VALIDITY_DAYS),
    currency: "AED",
    exchangeRate: 1,
    priceBasis: "Delivered",
    paymentTerms: "",
    deliveryPeriod: "",
    useSections: false,
    lines: [newLine(null)],
    termsTemplate: template?.id ?? "",
    terms: template?.body ?? "",
    notes: "",
    attachments: [],
  };
}
function formFromQuote(q: Quotation): QuotationForm {
  return {
    customerId: q.customerId, contactId: q.contactId, projectName: q.projectName, siteLocation: q.siteLocation,
    enquiryRef: q.enquiryRef, enquiryId: q.enquiryId ?? null, sectorId: q.sectorId, jobTypeId: q.jobTypeId, scopeOfWorkId: q.scopeOfWorkId, issuingLocationId: q.issuingLocationId, siteCountryId: q.siteCountryId, siteStateId: q.siteStateId, salespersonId: q.salespersonId, date: q.date, validUntil: q.validUntil,
    currency: q.currency, exchangeRate: q.exchangeRate, priceBasis: q.priceBasis, paymentTerms: q.paymentTerms,
    deliveryPeriod: q.deliveryPeriod, useSections: q.useSections, lines: q.lines, termsTemplate: q.termsTemplate,
    terms: q.terms, notes: q.notes, attachments: q.attachments,
  };
}

interface StoredDraft {
  savedAt: string;
  form: QuotationForm;
}
function readDraft(key: string): StoredDraft | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as StoredDraft) : null;
  } catch {
    return null;
  }
}
function writeDraft(key: string, form: QuotationForm) {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: new Date().toISOString(), form }));
  } catch {
    /* Storage full or disabled: autosave is best effort. */
  }
}
function clearDraft(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* Nothing to clear. */
  }
}

export function QuotationFormPage({ id }: { id?: string }) {
  const lookups = useQuotationLookups();
  const existing = useQuotation(id);
  const [reloadToken, setReloadToken] = useState(0);
  if (lookups.isPending || (id && existing.isPending))
    return (
      <div className="quote-form-layout">
        <CardSkeleton className="!min-h-[420px]" />
        <CardSkeleton className="hidden xl:block" />
      </div>
    );
  if (lookups.isError || existing.isError)
    return (
      <div className="dashboard-card">
        <DataState
          error
          title={existing.error instanceof ApiError && existing.error.status === 404 ? "This quotation doesn't exist." : undefined}
          onRetry={() => (lookups.isError ? lookups.refetch() : existing.refetch())}
        />
      </div>
    );
  const quote = existing.data;
  if (quote && (quote.status !== "draft" || quote.supersededBy))
    return (
      <div className="dashboard-card">
        <DataState title={`Only draft quotations can be edited. ${quote.number} Rev ${quote.revision} is ${quote.supersededBy ? "superseded" : "no longer a draft"}; revise it to make changes.`} />
        <div className="-mt-6 flex justify-center pb-4">
          <Button variant="outline" className="h-11" onClick={() => go(`${base}/${quote.id}`)}>
            Open quotation
          </Button>
        </div>
      </div>
    );
  return (
    <QuotationEditor
      key={`${id ?? "new"}:${reloadToken}`}
      lookups={lookups.data}
      quote={quote}
      onReload={async () => {
        await existing.refetch();
        setReloadToken((token) => token + 1);
      }}
    />
  );
}

function QuotationEditor({
  lookups,
  quote,
  onReload,
}: {
  lookups: QuotationLookups;
  quote?: Quotation;
  onReload: () => Promise<void>;
}) {
  const session = useSession();
  const storageKey = `ambitions-quote-draft:${quote?.id ?? "new"}`;
  const [initial] = useState(() => (quote ? formFromQuote(quote) : blankForm(session.user, lookups)));
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [conflict, setConflict] = useState(false);
  const [restore, setRestore] = useState(() => {
    const stored = readDraft(storageKey);
    return stored && JSON.stringify(stored.form) !== JSON.stringify(initial) ? stored : null;
  });
  const save = useSaveQuotation();
  const [repricing, setRepricing] = useState(false);
  const enquiryOptions = useEnquiryOptions();
  const { convert } = useEnquiryMutations();
  const { query } = useHashRoute();
  const prefilled = useRef(false);
  const rateBefore = useRef(0);
  const currencyCodes = useCurrencyCodes(form.currency);
  const rateStamp = useMasterList("currencies").data?.find((r) => r.code === form.currency)?.rate_updated_at;
  const rateDate = typeof rateStamp === "string" ? dateTime(rateStamp) : "";
  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(initial), [form, initial]);
  const totals = useMemo(() => quoteTotals(form.lines), [form.lines]);
  const approval = useMemo(() => approvalCheck(form.lines), [form.lines]);
  const customer = lookups.customers.find((c) => c.id === form.customerId);
  const canViewCost = session.can("quotation.view_cost");

  useEffect(() => {
    setLeaveGuard(dirty ? "You have unsaved changes to this quotation. Leave without saving?" : null);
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
  const set = <K extends keyof QuotationForm>(key: K, value: QuotationForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    clearErrors(key);
  };
  const pickCustomer = (next: Customer) => {
    setForm((current) => ({
      ...current,
      customerId: next.id,
      contactId: next.contacts[0]?.id ?? null,
      paymentTerms: next.paymentTerms,
    }));
    clearErrors("customerId");
  };
  /** Asks the server to move every line price from `fromRate` into `currency`. */
  const reprice = async (currency: string, fromRate: number, toRate?: number) => {
    const sent = form.lines;
    const price = (v: number) => (Number.isFinite(v) ? v : null);
    setRepricing(true);
    try {
      const result = await repriceLines({
        fromRate, toCurrency: currency, toRate,
        lines: sent.map((l) => ({ itemId: l.itemId ?? null, unitPrice: price(l.unitPrice), unitCost: price(l.unitCost) })),
      });
      setForm((current) => ({
        ...current,
        currency,
        exchangeRate: result.exchangeRate,
        lines: current.lines.map((line) => {
          const moved = result.lines[sent.findIndex((l) => l.id === line.id)];
          const vatPct = currency !== current.currency && currency === "AED" ? DEFAULT_VAT_PCT : line.vatPct;
          return { ...line, vatPct, unitPrice: moved?.unitPrice ?? line.unitPrice, unitCost: moved?.unitCost ?? line.unitCost };
        }),
      }));
      clearErrors("exchangeRate");
    } catch (error) {
      toast({ tone: "error", title: "Couldn’t convert prices", description: error instanceof Error ? error.message : undefined });
    } finally {
      setRepricing(false);
    }
  };
  const linked = enquiryOptions.data?.find((o) => o.id === form.enquiryId);
  const [madeCustomers, setMadeCustomers] = useState<number[]>([]);
  const pickEnquiry = (option: EnquiryOption | null) => {
    setForm((current) => ({ ...current, enquiryId: option?.id ?? null, enquiryRef: option?.number ?? "" }));
    const known = option?.customerId ? lookups.customers.find((c) => c.id === option.customerId) : undefined;
    if (known && !form.customerId) pickCustomer(known);
  };
  const createCustomerFromEnquiry = () => {
    if (!linked) return;
    convert.mutate(linked.id, {
      onSuccess: ({ customer }) => {
        setMadeCustomers((ids) => [...ids, linked.id]);
        pickCustomer(customer);
        toast({ title: "Customer created", description: customer.name });
      },
      onError: (error) => toast({ tone: "error", title: "Couldn’t create the customer", description: error.message }),
    });
  };
  // "Create quotation" on an enquiry opens this form with ?enquiry=<id>.
  useEffect(() => {
    const wanted = Number(query.get("enquiry"));
    if (quote || prefilled.current || !wanted || !enquiryOptions.data) return;
    prefilled.current = true;
    const option = enquiryOptions.data.find((o) => o.id === wanted);
    if (option) pickEnquiry(option);
  });
  const changeCurrency = (currency: string) => {
    const from = form.exchangeRate > 0 ? form.exchangeRate : lookups.exchangeRates[form.currency] ?? 1;
    void reprice(currency, from);
  };
  const changeDate = (date: string) => {
    setForm((current) => ({
      ...current,
      date,
      validUntil:
        date && current.validUntil === addDays(current.date, QUOTE_VALIDITY_DAYS)
          ? addDays(date, QUOTE_VALIDITY_DAYS)
          : current.validUntil,
    }));
    clearErrors("date", "validUntil");
  };
  const toggleSections = (on: boolean) =>
    setForm((current) => ({
      ...current,
      useSections: on,
      lines: current.lines.map((line) => ({ ...line, section: on ? (line.section ?? "Supply") : null })),
    }));

  function validate(submit: boolean): QuotationForm | null {
    const result = quotationFormSchema.safeParse(form);
    const next: Errors = {};
    if (!result.success)
      for (const issue of result.error.issues) {
        const key = issue.path.join(".");
        next[key] ??= issue.message;
      }
    if (submit) {
      if (totals.total <= 0) next.grandTotal = "Grand total must be more than 0 before submitting.";
      if (customer && customer.status !== "active")
        next.customerId = `${customer.name} is ${customer.status === "blocked" ? "blocked" : "on hold"}. Save a draft instead; submitting is blocked.`;
    }
    setErrors(next);
    if (Object.keys(next).length) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return null;
    }
    return result.success ? result.data : null;
  }

  function handleSave(submit: boolean) {
    if (save.isPending || repricing) return;
    const data = validate(submit);
    if (!data) return;
    save.mutate(
      { id: quote?.id, version: quote?.version, form: data, submit, user: session.user },
      {
        onSuccess: (saved) => {
          clearDraft(storageKey);
          setLeaveGuard(null);
          toast({
            title: !submit ? "Draft saved" : saved.status === "approved" ? "Submitted and approved automatically" : "Submitted for approval",
            description: `${saved.number} · Rev ${saved.revision}`,
          });
          go(`${base}/${saved.id}`);
        },
        onError: (error) => {
          if (error instanceof ApiError && error.code === "version_conflict") setConflict(true);
          else toast({ title: "Couldn't save the quotation", description: error.message, tone: "error" });
        },
      },
    );
  }
  function handleCancel() {
    if (!confirmLeave()) return;
    clearDraft(storageKey);
    go(quote ? `${base}/${quote.id}` : base);
  }

  const err = (path: string) => errors[path];
  const a11y = (path: string) => ({
    id: fieldId(path),
    "aria-invalid": errors[path] ? true : undefined,
    "aria-describedby": errors[path] ? `${fieldId(path)}-error` : undefined,
  });
  const num = (value: string) => (value === "" ? Number.NaN : Number(value));
  const show = (value: number) => (Number.isFinite(value) ? value : "");
  const busy = save.isPending;

  return (
    <div className="space-y-5">
      <div className="dashboard-card flex flex-wrap items-center justify-between gap-4 !py-5">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" size="icon" aria-label="Back to quotations" onClick={handleCancel}>
            <ArrowLeft size={18} />
          </Button>
          <div className="min-w-0">
            <p className="eyebrow text-muted-foreground">{quote ? "Edit draft" : "New quotation"}</p>
            <h2 className="mt-1 truncate text-lg font-semibold tracking-tight">
              {quote ? `${quote.number} · Rev ${quote.revision}` : "Untitled quotation"}
            </h2>
          </div>
          {quote && <QuotationStatusBadge status={quote.status} />}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {dirty ? "Unsaved changes · autosaved on this device" : "All changes saved"}
          {import.meta.env.DEV && quote && (
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await simulateExternalEdit(quote.id);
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
        <Banner
          tone="warning"
          title="This quote was changed by someone else, reload."
          action={<Button size="sm" onClick={() => void onReload()}>Reload</Button>}
        >
          Reloading gets the latest version. Your edits stay saved on this device, so you can restore them after reloading.
        </Banner>
      )}

      <div className="quote-form-layout">
        <div className="min-w-0 space-y-5">
          <section className="dashboard-card" aria-labelledby="qf-customer-title">
            <h2 id="qf-customer-title" className="mb-5 text-sm font-semibold">Customer & project</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Customer" htmlFor={fieldId("customerId")} error={err("customerId")} className="sm:col-span-2">
                <Combobox
                  {...{ id: fieldId("customerId") }}
                  items={lookups.customers}
                  value={form.customerId || null}
                  getKey={(c) => c.id}
                  getLabel={(c) => c.name}
                  getSearchText={(c) => `${c.name} ${c.city} ${c.country} ${c.trn ?? ""}`}
                  renderItem={(c) => (
                    <>
                      <span className="flex items-center gap-2 font-medium">
                        <span className="truncate">{c.name}</span>
                        {c.status !== "active" && <span className="status-badge status-delayed">{c.status === "blocked" ? "Blocked" : "On hold"}</span>}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {c.city ? `${c.city}, ` : ""}{c.country}{c.paymentTerms ? ` · ${c.paymentTerms}` : ""}
                      </span>
                    </>
                  )}
                  onChange={pickCustomer}
                  placeholder="Search customers…"
                  invalid={!!err("customerId")}
                  describedBy={err("customerId") ? `${fieldId("customerId")}-error` : undefined}
                />
              </Field>
              {customer && (
                <div className="space-y-3 sm:col-span-2">
                  {customer.status !== "active" && (
                    <Banner tone="warning" title={`${customer.name} is ${customer.status === "blocked" ? "blocked" : "on hold"}.`}>
                      You can save a draft, but submitting is blocked until accounts releases the customer.
                    </Banner>
                  )}
                </div>
              )}
              <Field label="Contact" htmlFor={fieldId("contactId")}>
                <select
                  {...a11y("contactId")}
                  className="q-input"
                  value={form.contactId ?? ""}
                  disabled={!customer?.contacts.length}
                  onChange={(event) => set("contactId", event.target.value || null)}
                >
                  {!customer && <option value="">Choose a customer first</option>}
                  {customer && !customer.contacts.length && <option value="">No contacts</option>}
                  {customer?.contacts.map((contact) => (
                    <option key={contact.id} value={contact.id}>{contact.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Salesperson" htmlFor={fieldId("salespersonId")} error={err("salespersonId")}>
                <select {...a11y("salespersonId")} className="q-input" value={form.salespersonId} onChange={(event) => set("salespersonId", event.target.value)}>
                  <option value="">Choose…</option>
                  {lookups.salespeople.map((person) => (
                    <option key={person.id} value={person.id}>{person.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Project name" htmlFor={fieldId("projectName")}>
                <input {...a11y("projectName")} className="q-input" value={form.projectName} onChange={(event) => set("projectName", event.target.value)} placeholder="e.g. DIP Phase 3 perimeter" />
              </Field>
              <Field label="Site location" htmlFor={fieldId("siteLocation")}>
                <input {...a11y("siteLocation")} className="q-input" value={form.siteLocation} onChange={(event) => set("siteLocation", event.target.value)} placeholder="e.g. Dubai Investment Park 2" />
              </Field>
              <GeographyFields form={form} set={(field, value) => set(field, value)} />
              <ClassificationFields idPrefix="qf" form={form} set={(field, value) => set(field, value)} />
              <Field
                label="Client enquiry (optional)"
                htmlFor={fieldId("enquiryId")}
                hint={!form.enquiryId && form.enquiryRef ? `“${form.enquiryRef}” is typed text and isn't linked to an enquiry.` : form.enquiryId && !linked ? `Linked to ${form.enquiryRef}.` : "Links this quote to a client enquiry and keeps its status up to date."}
              >
                <EnquiryPicker id={fieldId("enquiryId")} value={form.enquiryId ?? null} onChange={pickEnquiry} />
              </Field>
              {linked && !linked.customerId && !madeCustomers.includes(linked.id) && (
                <div className="sm:col-span-2">
                  <Banner title={`${linked.name} isn't a customer yet.`}>
                    A quotation needs a customer.{" "}
                    <Button type="button" size="sm" variant="outline" className="ml-1" disabled={convert.isPending} onClick={createCustomerFromEnquiry}>
                      {convert.isPending ? "Creating…" : "Create customer from this enquiry"}
                    </Button>
                  </Banner>
                </div>
              )}
              <Field label="Price basis" htmlFor={fieldId("priceBasis")}>
                <select {...a11y("priceBasis")} className="q-input" value={form.priceBasis} onChange={(event) => set("priceBasis", event.target.value as QuotationForm["priceBasis"])}>
                  {priceBases.map((basis) => <option key={basis}>{basis}</option>)}
                </select>
              </Field>
              <Field label="Quote date" htmlFor={fieldId("date")} error={err("date")}>
                <input {...a11y("date")} type="date" className="q-input" value={form.date} onChange={(event) => changeDate(event.target.value)} />
              </Field>
              <Field label="Valid until" htmlFor={fieldId("validUntil")} error={err("validUntil")}>
                <input {...a11y("validUntil")} type="date" className="q-input" min={form.date || undefined} value={form.validUntil} onChange={(event) => set("validUntil", event.target.value)} />
              </Field>
              <Field label="Currency" htmlFor={fieldId("currency")} hint={repricing ? "Converting prices…" : "Prices convert automatically when you change this."}>
                <select {...a11y("currency")} className="q-input" value={form.currency} disabled={repricing} onChange={(event) => changeCurrency(event.target.value)}>
                  {currencyCodes.map((currency) => <option key={currency}>{currency}</option>)}
                </select>
              </Field>
              {form.currency !== "AED" && (
                <Field label={`Exchange rate (AED per 1 ${form.currency})`} htmlFor={fieldId("exchangeRate")} error={err("exchangeRate")} hint={rateDate ? `Master rate last updated ${rateDate}.` : undefined}>
                  <input {...a11y("exchangeRate")} type="number" inputMode="decimal" step="0.0001" min="0" className="q-input q-num" value={show(form.exchangeRate)} onChange={(event) => set("exchangeRate", num(event.target.value))}
                    onFocus={() => { rateBefore.current = form.exchangeRate; }}
                    onBlur={() => { const from = rateBefore.current; if (from > 0 && form.exchangeRate > 0 && from !== form.exchangeRate) void reprice(form.currency, from, form.exchangeRate); }} />
                </Field>
              )}
              <Field label="Payment terms" htmlFor={fieldId("paymentTerms")}>
                <input {...a11y("paymentTerms")} className="q-input" value={form.paymentTerms} onChange={(event) => set("paymentTerms", event.target.value)} placeholder="e.g. 30 days from invoice" />
              </Field>
              <Field label="Delivery period" htmlFor={fieldId("deliveryPeriod")}>
                <input {...a11y("deliveryPeriod")} className="q-input" value={form.deliveryPeriod} onChange={(event) => set("deliveryPeriod", event.target.value)} placeholder="e.g. 2–3 weeks from order" />
              </Field>
            </div>
          </section>

          <LineItemsEditor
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
          />

          {canViewCost && (
            <CostMarginPanel
              lines={form.lines}
              totals={totals}
              currency={form.currency}
              minMarginPct={APPROVAL_RULES.minMarginPct}
              onCostChange={(id, unitCost) =>
                setForm((current) => ({
                  ...current,
                  lines: current.lines.map((line) => (line.id === id ? { ...line, unitCost } : line)),
                }))
              }
            />
          )}

          <section className="dashboard-card space-y-4" aria-labelledby="qf-terms-title">
            <h2 id="qf-terms-title" className="text-sm font-semibold">Terms, notes & attachments</h2>
            <Field label="Terms template" htmlFor={fieldId("termsTemplate")}>
              <select
                {...a11y("termsTemplate")}
                className="q-input"
                value={form.termsTemplate}
                onChange={(event) => {
                  const template = lookups.termsTemplates.find((t) => t.id === event.target.value);
                  if (!template) return;
                  const edited = form.terms && !lookups.termsTemplates.some((t) => t.body === form.terms);
                  if (edited && !window.confirm("Replace your edited terms with this template?")) return;
                  setForm((current) => ({ ...current, termsTemplate: template.id, terms: template.body }));
                }}
              >
                {lookups.termsTemplates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
              </select>
            </Field>
            <Field label="Terms & conditions" htmlFor={fieldId("terms")}>
              <textarea {...a11y("terms")} className="q-input" rows={6} value={form.terms} onChange={(event) => set("terms", event.target.value)} />
            </Field>
            <Field label="Notes" htmlFor={fieldId("notes")} hint="Printed on the quotation below the terms.">
              <textarea {...a11y("notes")} className="q-input" rows={3} value={form.notes} onChange={(event) => set("notes", event.target.value)} />
            </Field>
            <div className="q-field">
              <span className="q-field-label">Attachments</span>
              <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground hover:bg-muted/50">
                <Paperclip size={15} />
                Add files
                <input
                  type="file"
                  multiple
                  className="sr-only"
                  onChange={(event) => {
                    const files = Array.from(event.target.files ?? []).map((file) => ({ id: uid("file"), name: file.name, size: file.size }));
                    set("attachments", [...form.attachments, ...files]);
                    event.target.value = "";
                  }}
                />
              </label>
              {form.attachments.length > 0 && (
                <ul className="mt-1 divide-y divide-border rounded-xl border border-border">
                  {form.attachments.map((file) => (
                    <li key={file.id} className="flex items-center gap-3 py-1 pl-3 pr-1 text-sm">
                      <Paperclip size={14} className="shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{file.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{Math.max(1, Math.round(file.size / 1024))} KB</span>
                      <Button variant="ghost" size="icon" aria-label={`Remove ${file.name}`} onClick={() => set("attachments", form.attachments.filter((f) => f.id !== file.id))}>
                        <X size={14} />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="q-hint">Files aren't uploaded in this demo; only their names are kept.</p>
            </div>
          </section>
        </div>

        <aside className="quote-totals dashboard-card" aria-labelledby="qf-totals-title">
          <h2 id="qf-totals-title" className="mb-3 text-sm font-semibold">Totals</h2>
          <TotalsList totals={totals} currency={form.currency} error={err("grandTotal")} />
          <div className="mt-4 rounded-2xl bg-muted/60 p-3 text-xs">
            {approval.required ? (
              <>
                <p className="font-medium">Needs manager approval</p>
                <ul className="mt-1 list-disc pl-4 text-muted-foreground">
                  {approval.reasons.map((reason) => <li key={reason}>{reason}</li>)}
                </ul>
              </>
            ) : (
              <p className="text-muted-foreground">
                Within limits (discount ≤ {APPROVAL_RULES.maxLineDiscountPct}%, margin ≥ {APPROVAL_RULES.minMarginPct}%). Submitting approves it straight away.
              </p>
            )}
          </div>
          <div className="mt-5 hidden flex-col gap-2 xl:flex">
            <Button className="h-11" disabled={busy} onClick={() => handleSave(true)}>
              <Send size={15} />
              {busy ? "Saving…" : "Submit for approval"}
            </Button>
            <Button variant="outline" className="h-11" disabled={busy} onClick={() => handleSave(false)}>
              <Check size={15} />
              Save draft
            </Button>
            <Button variant="ghost" className="h-11" disabled={busy} onClick={handleCancel}>
              Cancel
            </Button>
          </div>
          <Button variant="ghost" className="mt-4 h-11 w-full xl:hidden" disabled={busy} onClick={handleCancel}>
            Cancel
          </Button>
        </aside>
      </div>

      <div className="quote-mobile-bar">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] text-muted-foreground">Grand total</p>
          <p className="q-amount truncate text-sm font-semibold">{money(totals.total, form.currency)}</p>
        </div>
        <Button variant="outline" className="h-11 px-3" disabled={busy} onClick={() => handleSave(false)}>
          Save draft
        </Button>
        <Button className="h-11 px-3" disabled={busy} onClick={() => handleSave(true)}>
          {busy ? "Saving…" : "Submit"}
        </Button>
      </div>
    </div>
  );
}
