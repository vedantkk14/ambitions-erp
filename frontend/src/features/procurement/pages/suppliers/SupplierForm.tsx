import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CardSkeleton, DataState } from "../../../../components/ui/async-state";
import { DocForm, errorAt } from "../../components/DocForm";
import { Banner, Field, FormSection } from "../../components/Field";
import { LineEditor } from "../../components/LineEditor";
import { StatusChip } from "../../components/StatusChip";
import { useDebounced } from "../../components/Combobox";
import { statusLabel } from "./supplier-labels";
import { useLookups, useSaveSupplier, useSupplier, useSupplierDuplicates } from "../../hooks/queries";
import { useMe } from "../../hooks/use-me";
import { navigate } from "../../hooks/use-route";
import { procurementPath } from "../../routes";
import { daysUntil, formatDate } from "../../lib/format";
import { t } from "../../i18n";
import {
  paymentTermsSchema, supplierDocTypeSchema, supplierFormSchema, supplierStatusSchema,
  supplierTypeSchema, type Supplier, type SupplierFormValues, type SupplierPayload,
} from "../../types";

const COUNTRIES = ["United Arab Emirates", "Saudi Arabia", "Oman", "Qatar", "China", "India", "Germany", "Italy", "Turkey", "South Korea"];
const opts = (xs: readonly string[]) => xs.map((x) => ({ value: x, label: x }));
const rid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 9)}`;

function toForm(s?: Supplier): SupplierFormValues {
  return {
    name: s?.name ?? "", type: s?.type ?? "Manufacturer", categories: s?.categories ?? [], country: s?.country ?? "United Arab Emirates",
    city: s?.city ?? "", address: s?.address ?? "", trn: s?.trn ?? "", tradeLicenceNo: s?.tradeLicenceNo ?? "", tradeLicenceExpiry: s?.tradeLicenceExpiry ?? "",
    currency: s?.currency ?? "AED", paymentTerms: s?.paymentTerms ?? "Net 30", leadTimeDays: s?.leadTimeDays ?? 7,
    status: s?.status ?? "Active", statusReason: s?.statusReason ?? "",
    contacts: s?.contacts ?? [{ id: rid("c"), name: "", role: "", email: "", phone: "", primary: true }],
    documents: s?.documents ?? [],
    bank: s?.bank ?? { bankName: "", accountName: "", iban: "", swift: "" },
    version: s?.version,
  };
}

export function SupplierFormPage({ id }: { id?: string }) {
  const q = useSupplier(id);
  if (id && q.isPending) return <div className="proc-page"><CardSkeleton /><CardSkeleton /></div>;
  if (id && q.isError) return <div className="dashboard-card"><DataState error onRetry={() => q.refetch()} /></div>;
  return <SupplierForm id={id} supplier={q.data} onReload={() => q.refetch()} />;
}

function SupplierForm({ id, supplier, onReload }: { id?: string; supplier?: Supplier; onReload: () => Promise<{ data?: Supplier }> }) {
  const { can } = useMe();
  const save = useSaveSupplier(id);
  const lookups = useLookups();
  const form = useForm<SupplierFormValues, unknown, SupplierPayload>({ resolver: zodResolver(supplierFormSchema), defaultValues: toForm(supplier), mode: "onTouched" });
  const { register, control, watch, formState: { errors } } = form;

  const name = useDebounced(watch("name") ?? "", 400);
  const trn = useDebounced(watch("trn") ?? "", 400);
  const dupes = useSupplierDuplicates(name.trim(), trn.trim(), id);
  const status = watch("status");
  const country = watch("country");
  const locked = supplier?.status === "Blacklisted";
  const canBank = can("supplier.bank") && !supplier?.bankHidden;

  if (!can("supplier.edit")) return <Banner tone="warning">{t("perm.noEdit")}</Banner>;

  return (
    <DocForm
      form={form}
      draftKey={`supplier:${id ?? "new"}`}
      cancelHref={id ? `#${procurementPath("suppliers", id)}` : `#${procurementPath("suppliers")}`}
      submitLabel={id ? t("common.saveChanges") : t("supplier.create")}
      onReload={async () => { const r = await onReload(); if (r.data) form.reset(toForm(r.data)); }}
      onSubmit={(v) => save.mutateAsync({ ...v, bank: canBank ? v.bank : undefined, version: supplier?.version })}
      onSuccess={(r) => navigate(procurementPath("suppliers", (r as Supplier).id))}
      totals={supplier && <span className="text-[12px] text-muted-foreground">{supplier.code} · <StatusChip status={supplier.status} label={statusLabel(supplier.status)} /></span>}
    >
      {dupes.data && dupes.data.length > 0 && (
        <Banner tone="warning">
          <p className="font-medium">{t("supplier.dupTitle")}</p>
          <ul className="mt-1 text-[12px]">
            {dupes.data.map((d) => <li key={d.id}><a className="order-link" href={`#${procurementPath("suppliers", d.id)}`}>{d.code}</a> {d.name} — {t(d.reason === "trn" ? "supplier.dupTrn" : "supplier.dupName")}</li>)}
          </ul>
        </Banner>
      )}
      {locked && <Banner tone="danger">{t("supplier.lockedBlacklisted")}</Banner>}

      <fieldset disabled={locked} className="contents">
        <FormSection title={t("form.general")}>
          <Field label={t("supplier.name")} required error={errors.name?.message} wide><input className="proc-input" autoComplete="organization" {...register("name")} /></Field>
          <Field label={t("col.type")} required><select className="proc-select" {...register("type")}>{opts(supplierTypeSchema.options).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
          <Field label={t("col.country")} required error={errors.country?.message}><select className="proc-select" {...register("country")}>{opts(COUNTRIES).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
          <Field label={t("supplier.city")}><input className="proc-input" {...register("city")} /></Field>
          <Field label={t("supplier.address")} wide><input className="proc-input" autoComplete="street-address" {...register("address")} /></Field>
          <div className="proc-field is-wide" role="group" aria-labelledby="cat-label">
            <span id="cat-label" className="proc-label">{t("col.categories")}<span aria-hidden="true" className="proc-required">*</span></span>
            <Controller control={control} name="categories" render={({ field }) => (
              <div className="proc-chips">
                {(lookups.data?.categories ?? []).map((c) => {
                  const on = field.value?.includes(c);
                  return (
                    <label key={c} className={`proc-chip-toggle ${on ? "is-on" : ""}`}>
                      <input type="checkbox" className="sr-only" checked={!!on} onChange={() => field.onChange(on ? field.value!.filter((x) => x !== c) : [...(field.value ?? []), c])} />{c}
                    </label>
                  );
                })}
              </div>
            )} />
            {errors.categories && <p role="alert" className="proc-error">{t("v.atLeastOne")}</p>}
          </div>
        </FormSection>

        <FormSection title={t("form.taxLicence")} description={country === "United Arab Emirates" ? t("supplier.trnHelpUae") : t("supplier.trnHelpForeign")}>
          <Field label={t("col.trn")} required={country === "United Arab Emirates"} error={errors.trn?.message} hint={t("supplier.trnHint")}>
            <input className="proc-input" inputMode="numeric" maxLength={15} dir="ltr" {...register("trn")} />
          </Field>
          <Field label={t("supplier.tradeLicenceNo")}><input className="proc-input" dir="ltr" {...register("tradeLicenceNo")} /></Field>
          <Field label={t("supplier.tradeLicenceExpiry")} hint={<ExpiryHint date={watch("tradeLicenceExpiry")} />}><input type="date" className="proc-input" {...register("tradeLicenceExpiry")} /></Field>
        </FormSection>

        <FormSection title={t("form.commercial")}>
          <Field label={t("col.currency")} required><select className="proc-select" {...register("currency")}>{opts((lookups.data?.currencies ?? []).map((c) => c.code)).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
          <Field label={t("supplier.paymentTerms")} required><select className="proc-select" {...register("paymentTerms")}>{opts(paymentTermsSchema.options).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
          <Field label={t("supplier.leadTimeDays")} required error={errors.leadTimeDays?.message}><input className="proc-input" type="number" inputMode="numeric" min={0} {...register("leadTimeDays")} /></Field>
        </FormSection>

        <FormSection title={t("tab.contacts")}>
          <div className="is-wide">
            <LineEditor
              form={form} name="contacts" addLabel={t("supplier.addContact")}
              newRow={() => ({ id: rid("c"), name: "", role: "", email: "", phone: "", primary: false })}
              fields={[
                { name: "name", label: t("contact.name"), required: true, width: "22%" },
                { name: "role", label: t("contact.role"), width: "16%" },
                { name: "email", label: t("contact.email"), type: "email", width: "26%" },
                { name: "phone", label: t("contact.phone"), type: "tel", width: "20%" },
                { name: "primary", label: t("supplier.primary"), type: "checkbox", width: "8%" },
              ]}
              summary={(i) => <ContactSummary c={watch(`contacts.${i}`)} />}
            />
          </div>
        </FormSection>

        <FormSection title={t("supplier.certDocs")} description={t("supplier.certHelp")}>
          <div className="is-wide">
            <LineEditor
              form={form} name="documents" addLabel={t("supplier.addDoc")} emptyText={t("supplier.noDocs")}
              newRow={() => ({ id: rid("sd"), type: "ISO 9001", number: "", expiry: "", fileName: "" })}
              fields={[
                { name: "type", label: t("col.docType"), type: "select", options: opts(supplierDocTypeSchema.options), width: "24%" },
                { name: "number", label: t("col.number"), required: true, width: "28%" },
                { name: "expiry", label: t("col.expiry"), type: "date", required: true, width: "22%" },
                { name: "status", label: t("col.status"), width: "18%", render: (i) => <ExpiryHint date={watch(`documents.${i}.expiry`)} /> },
              ]}
              summary={(i) => { const d = watch(`documents.${i}`); return <p className="text-[13px]">{d?.type} · {d?.number || "—"} <ExpiryHint date={d?.expiry} /></p>; }}
            />
          </div>
        </FormSection>

        {canBank ? (
          <FormSection title={t("tab.bank")} description={t("bank.help")}>
            <Field label={t("bank.name")}><input className="proc-input" {...register("bank.bankName")} /></Field>
            <Field label={t("bank.account")}><input className="proc-input" {...register("bank.accountName")} /></Field>
            <Field label={t("bank.iban")} error={errorAt(errors, "bank.iban")} hint="AE07 0331 2345 6789 0123 456"><input className="proc-input uppercase" dir="ltr" {...register("bank.iban", { setValueAs: (v: string) => v.replace(/\s/g, "").toUpperCase() })} /></Field>
            <Field label={t("bank.swift")} error={errorAt(errors, "bank.swift")}><input className="proc-input uppercase" dir="ltr" {...register("bank.swift", { setValueAs: (v: string) => v.trim().toUpperCase() })} /></Field>
          </FormSection>
        ) : (
          <Banner tone="info">{t("perm.bank")}</Banner>
        )}
      </fieldset>

      <FormSection title={t("col.status")} description={can("supplier.status") ? undefined : t("perm.status")}>
        <Field label={t("col.status")}>
          <select className="proc-select" disabled={!can("supplier.status")} {...register("status")}>
            {supplierStatusSchema.options.map((x) => <option key={x} value={x}>{statusLabel(x)}</option>)}
          </select>
        </Field>
        {status !== "Active" && (
          <Field label={t("supplier.statusReason")} required error={errors.statusReason?.message} wide>
            <textarea className="proc-input min-h-20 py-2" disabled={!can("supplier.status")} {...register("statusReason")} />
          </Field>
        )}
      </FormSection>
    </DocForm>
  );
}

function ContactSummary({ c }: { c?: { name?: string; role?: string; email?: string; phone?: string; primary?: boolean } }) {
  return (
    <div className="text-[13px]">
      <p className="font-medium">{c?.name || "—"} {c?.primary && <StatusChip status="Preferred" label={t("supplier.primary")} />}</p>
      <p className="truncate text-[11px] text-muted-foreground">{[c?.role, c?.email, c?.phone].filter(Boolean).join(" · ")}</p>
    </div>
  );
}

function ExpiryHint({ date }: { date?: string }) {
  if (!date) return null;
  const days = daysUntil(date);
  if (days < 0) return <StatusChip status="Expired" label={t("doc.expiredAgo", { n: -days })} />;
  if (days <= 30) return <StatusChip status="Expiring" label={t("doc.expiresIn", { n: days })} />;
  return <span className="text-[11px] text-muted-foreground">{t("doc.validUntil", { date: formatDate(date) })}</span>;
}
