import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { DocForm } from "../../components/DocForm";
import { Banner, FormSection } from "../../components/Field";
import { LineEditor } from "../../components/LineEditor";
import { ItemPicker } from "../../components/ItemPicker";
import { SupplierPicker } from "../../components/SupplierPicker";
import { MoneyInput } from "../../components/MoneyInput";
import { ApiError, mappingsApi } from "../../api";
import { useLookups, useMappingActions } from "../../hooks/queries";
import { useMe } from "../../hooks/use-me";
import { navigate } from "../../hooks/use-route";
import { procurementPath } from "../../routes";
import { formatMoney } from "../../lib/format";
import { t, tMsg } from "../../i18n";
import { mappingFormSchema, type MappingFormValues } from "../../types";

const schema = z.object({ rows: z.array(mappingFormSchema).min(1, "v.atLeastOne") });
type In = z.input<typeof schema>;
type Out = z.output<typeof schema>;

const blank = (): MappingFormValues => ({
  itemId: "", supplierId: "", supplierItemCode: "", purchaseUom: "kg", conversion: 1, lastPriceMinor: 0,
  currency: "AED", moq: 0, leadTimeDays: 7, validTill: "", preferred: false,
});

/** Add many item–supplier pairs at once. Server dry-run validation is shown per row before saving. */
export function MappingBulkPage() {
  const { can } = useMe();
  const { bulkCreate } = useMappingActions();
  const lookups = useLookups();
  const [rowErrors, setRowErrors] = useState<Record<string, string>[]>([]);
  const form = useForm<In, unknown, Out>({ resolver: zodResolver(schema), defaultValues: { rows: [blank(), blank()] } });
  const { control, watch, setValue } = form;
  const showPrice = can("price.view");

  if (!can("mapping.edit")) return <Banner tone="warning">{t("perm.noEdit")}</Banner>;

  const rowError = (i: number) => {
    const e = rowErrors[i];
    return e && Object.keys(e).length ? Object.values(e).map((m) => tMsg(m)).join(" · ") : undefined;
  };

  return (
    <DocForm
      form={form}
      draftKey="mapping:bulk"
      cancelHref={`#${procurementPath("item-supplier-mapping")}`}
      submitLabel={t("mapping.saveAll", { n: watch("rows")?.length ?? 0 })}
      onSubmit={async ({ rows }) => {
        const errors = await mappingsApi.validate(rows);
        setRowErrors(errors);
        if (errors.some((e) => Object.keys(e).length)) throw new ApiError(400, "errors.rowErrors");
        return bulkCreate.mutateAsync(rows);
      }}
      onSuccess={() => navigate(procurementPath("item-supplier-mapping"))}
      totals={<span className="text-[12px] text-muted-foreground">{t("mapping.bulkHint")}</span>}
    >
      <FormSection title={t("mapping.bulkAdd")} description={t("mapping.bulkHelp")}>
        <div className="is-wide">
          <LineEditor
            form={form} name="rows" addLabel={t("lines.add")} rowError={rowError}
            newRow={blank}
            fields={[
              { name: "itemId", label: t("col.item"), required: true, width: "220px", render: (i) => (
                <Controller control={control} name={`rows.${i}.itemId`} render={({ field }) => (
                  <ItemPicker value={field.value} onChange={(v, it) => { field.onChange(v); if (it) setValue(`rows.${i}.purchaseUom`, it.baseUom); }} />
                )} />
              ) },
              { name: "supplierId", label: t("col.supplier"), required: true, width: "220px", render: (i) => (
                <Controller control={control} name={`rows.${i}.supplierId`} render={({ field }) => (
                  <SupplierPicker value={field.value} onChange={(v, s) => { field.onChange(v); if (s) { setValue(`rows.${i}.currency`, s.currency); setValue(`rows.${i}.leadTimeDays`, s.leadTimeDays); } }} />
                )} />
              ) },
              { name: "supplierItemCode", label: t("col.supplierItemCode"), width: "120px" },
              { name: "purchaseUom", label: t("col.purchaseUom"), type: "select", options: (lookups.data?.uoms ?? []).map((u) => ({ value: u, label: u })), width: "90px" },
              { name: "conversion", label: t("mapping.conv"), type: "number", step: "0.001", width: "90px" },
              { name: "currency", label: t("col.currency"), type: "select", options: (lookups.data?.currencies ?? []).map((c) => ({ value: c.code, label: c.code })), width: "80px" },
              { name: "lastPriceMinor", label: t("col.lastPrice"), width: "120px", hidden: !showPrice, render: (i) => (
                <Controller control={control} name={`rows.${i}.lastPriceMinor`} render={({ field }) => <MoneyInput value={Number(field.value)} onChange={field.onChange} aria-label={`${t("col.lastPrice")} ${i + 1}`} />} />
              ) },
              { name: "leadTimeDays", label: t("col.leadTime"), type: "number", width: "80px" },
              { name: "validTill", label: t("col.validTill"), type: "date", width: "140px" },
              { name: "preferred", label: t("mapping.preferred"), type: "checkbox", width: "70px" },
            ]}
            summary={(i) => {
              const r = watch(`rows.${i}`);
              return (
                <div className="text-[13px]">
                  <p className="font-medium">{r?.itemId ? r.supplierItemCode || t("mapping.rowReady") : t("mapping.rowIncomplete")}</p>
                  <p className="text-[11px] text-muted-foreground">{r?.purchaseUom} × {String(r?.conversion)} · {showPrice ? formatMoney(Number(r?.lastPriceMinor) || 0, r?.currency) : ""}</p>
                </div>
              );
            }}
          />
        </div>
      </FormSection>
    </DocForm>
  );
}
