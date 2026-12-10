import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CardSkeleton, DataState } from "../../../../components/ui/async-state";
import { DocForm } from "../../components/DocForm";
import { Banner, Field, FormSection } from "../../components/Field";
import { ItemPicker } from "../../components/ItemPicker";
import { SupplierPicker } from "../../components/SupplierPicker";
import { MoneyInput } from "../../components/MoneyInput";
import { HiddenValue } from "../suppliers/SupplierDetail";
import { useFxRates, useItem, useLookups, useMapping, useMappingsFor, useSaveMapping } from "../../hooks/queries";
import { useMe } from "../../hooks/use-me";
import { navigate, useHashRoute } from "../../hooks/use-route";
import { procurementPath } from "../../routes";
import { fxToAed, pricePerBaseUom } from "../../lib/calc";
import { daysUntil, formatDate, formatMoney, formatQty } from "../../lib/format";
import { t } from "../../i18n";
import { mappingFormSchema, type Mapping, type MappingFormValues, type MappingPayload } from "../../types";

function toForm(m?: Mapping, itemId = ""): MappingFormValues {
  return {
    itemId: m?.itemId ?? itemId, supplierId: m?.supplierId ?? "", supplierItemCode: m?.supplierItemCode ?? "",
    purchaseUom: m?.purchaseUom ?? "kg", conversion: m?.conversion ?? 1, lastPriceMinor: m?.lastPriceMinor ?? 0,
    currency: m?.currency ?? "AED", moq: m?.moq ?? 0, leadTimeDays: m?.leadTimeDays ?? 7, validTill: m?.validTill ?? "",
    preferred: m?.preferred ?? false, version: m?.version,
  };
}

export function MappingFormPage({ id }: { id?: string }) {
  const q = useMapping(id);
  const { params } = useHashRoute();
  if (id && q.isPending) return <div className="proc-page"><CardSkeleton /></div>;
  if (id && q.isError) return <div className="dashboard-card"><DataState error onRetry={() => q.refetch()} /></div>;
  return <MappingForm id={id} mapping={q.data} initialItem={params.get("item") ?? ""} onReload={() => q.refetch()} />;
}

function MappingForm({ id, mapping, initialItem, onReload }: { id?: string; mapping?: Mapping; initialItem: string; onReload: () => Promise<{ data?: Mapping }> }) {
  const { can } = useMe();
  const save = useSaveMapping(id);
  const fx = useFxRates();
  const lookups = useLookups();
  const form = useForm<MappingFormValues, unknown, MappingPayload>({ resolver: zodResolver(mappingFormSchema), defaultValues: toForm(mapping, initialItem), mode: "onTouched" });
  const { register, control, watch, setValue, formState: { errors } } = form;
  const [itemId, supplierId, uom, conversion, price, currency, validTill, preferred] =
    watch(["itemId", "supplierId", "purchaseUom", "conversion", "lastPriceMinor", "currency", "validTill", "preferred"]);
  const item = useItem(itemId || undefined);
  const siblings = useMappingsFor({ item: itemId, page_size: 100 }, !!itemId);
  const showPrice = can("price.view");

  const others = (siblings.data?.results ?? []).filter((m) => m.id !== id);
  const duplicate = others.find((m) => m.supplierId === supplierId);
  const currentPreferred = others.find((m) => m.preferred);
  const conv = Number(conversion) || 0;
  const baseUom = item.data?.baseUom;
  const perBaseAed = conv > 0 && fx.data ? fxToAed(pricePerBaseUom(Number(price) || 0, conv), fx.data[currency ?? "AED"]) : null;

  if (!can("mapping.edit")) return <Banner tone="warning">{t("perm.noEdit")}</Banner>;

  return (
    <DocForm
      form={form}
      draftKey={`mapping:${id ?? "new"}`}
      cancelHref={id ? `#${procurementPath("item-supplier-mapping", id)}` : `#${procurementPath("item-supplier-mapping")}`}
      submitLabel={id ? t("common.saveChanges") : t("mapping.create")}
      onReload={async () => { const r = await onReload(); if (r.data) form.reset(toForm(r.data)); }}
      onSubmit={(v) => save.mutateAsync({ ...v, version: mapping?.version })}
      onSuccess={(r) => navigate(procurementPath("item-supplier-mapping", (r as Mapping).id))}
      totals={showPrice && perBaseAed != null && baseUom && <p className="text-[12px]"><span className="text-muted-foreground">{t("mapping.landedBase")}</span> <b className="tabular-nums">{formatMoney(perBaseAed)}</b> / {baseUom}</p>}
    >
      {duplicate && (
        <Banner tone="danger">
          {t("mapping.duplicateBlocked")} <a className="order-link" href={`#${procurementPath("item-supplier-mapping", duplicate.id)}`}>{t("mapping.openExisting")}</a>
        </Banner>
      )}
      <FormSection title={t("mapping.pair")}>
        <Field label={t("col.item")} required error={errors.itemId?.message} wide>
          <Controller control={control} name="itemId" render={({ field }) => (
            <ItemPicker value={field.value} disabled={!!id} onChange={(v, it) => { field.onChange(v); if (it && !id) { setValue("purchaseUom", it.baseUom); setValue("conversion", 1); } }} />
          )} />
        </Field>
        <Field label={t("col.supplier")} required error={duplicate ? "v.duplicatePair" : errors.supplierId?.message} wide>
          <Controller control={control} name="supplierId" render={({ field }) => (
            <SupplierPicker value={field.value} disabled={!!id} onChange={(v, s) => { field.onChange(v); if (s) { setValue("currency", s.currency); setValue("leadTimeDays", s.leadTimeDays); } }} />
          )} />
        </Field>
        <Field label={t("col.supplierItemCode")}><input className="proc-input" dir="ltr" {...register("supplierItemCode")} /></Field>
      </FormSection>

      <FormSection title={t("mapping.uomSection")} description={t("mapping.uomHelp")}>
        <Field label={t("col.purchaseUom")} required><select className="proc-select" {...register("purchaseUom")}>{(lookups.data?.uoms ?? []).map((u) => <option key={u} value={u}>{u}</option>)}</select></Field>
        <Field label={t("mapping.conversion", { base: baseUom ?? "—" })} required error={errors.conversion?.message}
          hint={conv > 0 && baseUom ? t("mapping.conversionHint", { uom: uom ?? "", qty: formatQty(conv, baseUom) }) : undefined}>
          <input className="proc-input" type="number" step="0.001" min={0} inputMode="decimal" {...register("conversion")} />
        </Field>
        <Field label={t("col.moq")} error={errors.moq?.message} hint={uom}><input className="proc-input" type="number" step="0.001" min={0} inputMode="decimal" {...register("moq")} /></Field>
      </FormSection>

      <FormSection title={t("mapping.priceSection")}>
        <Field label={t("col.currency")} required><select className="proc-select" {...register("currency")}>{(lookups.data?.currencies ?? []).map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}</select></Field>
        {showPrice ? (
          <Field label={t("mapping.lastPricePer", { uom: uom ?? "" })} error={errors.lastPriceMinor?.message}
            hint={currency !== "AED" && fx.data ? t("mapping.fxHint", { rate: fx.data[currency ?? "AED"], aed: formatMoney(fxToAed(Number(price) || 0, fx.data[currency ?? "AED"])) }) : undefined}>
            <Controller control={control} name="lastPriceMinor" render={({ field }) => <MoneyInput value={Number(field.value)} onChange={field.onChange} onBlur={field.onBlur} currency={currency} />} />
          </Field>
        ) : (
          <Field label={t("col.lastPrice")}><div className="proc-input flex items-center"><HiddenValue /></div></Field>
        )}
        <Field label={t("col.leadTime")} required error={errors.leadTimeDays?.message} hint={t("common.days")}><input className="proc-input" type="number" min={0} inputMode="numeric" {...register("leadTimeDays")} /></Field>
        <Field label={t("col.validTill")} hint={validTill && daysUntil(validTill) < 0 ? t("mapping.expiredOn", { date: formatDate(validTill) }) : undefined}><input className="proc-input" type="date" {...register("validTill")} /></Field>
      </FormSection>

      <FormSection title={t("mapping.preferred")}>
        <label className="proc-check-row is-wide">
          <input type="checkbox" className="proc-check" {...register("preferred")} />
          <span>
            <span className="font-medium">{t("mapping.preferredLabel")}</span>
            <span className="block text-[12px] text-muted-foreground">
              {preferred && currentPreferred ? t("mapping.replacesPreferred", { name: currentPreferred.supplierName })
                : !currentPreferred && itemId ? t("mapping.firstIsPreferred") : t("mapping.preferredHelp")}
            </span>
          </span>
        </label>
      </FormSection>
    </DocForm>
  );
}
