import { useState } from "react";
import { Pencil, Star, Trash2 } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { AuditTrail, DocDetail, PrintSheet } from "../../components/DocDetail";
import { Banner } from "../../components/Field";
import { StatusChip } from "../../components/StatusChip";
import { StockLine } from "../../components/ItemPicker";
import { ConfirmDialog } from "../../components/Dialogs";
import { HiddenValue } from "../suppliers/SupplierDetail";
import { useFxRates, useItem, useMapping, useMappingActions, useMappingsFor } from "../../hooks/queries";
import { useMe } from "../../hooks/use-me";
import { navigate } from "../../hooks/use-route";
import { procurementPath } from "../../routes";
import { fxToAed, pricePerBaseUom } from "../../lib/calc";
import { formatDate, formatMoney, formatQty } from "../../lib/format";
import { t } from "../../i18n";

export function MappingDetail({ id }: { id: string }) {
  const { can } = useMe();
  const q = useMapping(id);
  const m = q.data;
  const item = useItem(m?.itemId);
  const fx = useFxRates();
  const others = useMappingsFor({ item: m?.itemId, page_size: 100 }, !!m);
  const actions = useMappingActions();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canEdit = can("mapping.edit");
  const editHref = `#${procurementPath("item-supplier-mapping", id, "edit")}`;
  const perBase = m && m.lastPriceMinor != null && fx.data ? fxToAed(pricePerBaseUom(m.lastPriceMinor, m.conversion), fx.data[m.currency]) : null;

  return (
    <>
      <DocDetail
        backHref={`#${procurementPath("item-supplier-mapping")}`}
        backLabel={t("nav.mapping")}
        isPending={q.isPending}
        isError={q.isError}
        onRetry={() => q.refetch()}
        code={m && `${m.itemCode} ↔ ${m.supplierCode}`}
        title={m && `${m.itemName} — ${m.supplierName}`}
        status={m?.preferred && <StatusChip status="Preferred" label={t("mapping.preferred")} />}
        badges={m && <>
          {m.expired && <StatusChip status="Expired" label={t("mapping.expiredOn", { date: formatDate(m.validTill) })} />}
          {m.supplierStatus !== "Active" && <StatusChip status={m.supplierStatus} />}
        </>}
        banner={m?.expired && <Banner tone="warning">{t("mapping.expiredBanner")}</Banner>}
        actions={m && canEdit && <>
          {!m.preferred && <Button size="sm" variant="outline" disabled={actions.setPreferred.isPending || m.supplierStatus === "Blacklisted"} onClick={() => actions.setPreferred.mutate(m.id)}><Star size={13} />{t("mapping.makePreferred")}</Button>}
          <Button size="sm" variant="outline" onClick={() => setConfirmDelete(true)}><Trash2 size={13} />{t("common.delete")}</Button>
          <Button size="sm" asChild><a href={editHref}><Pencil size={13} />{t("common.edit")}</a></Button>
        </>}
        primaryAction={m && canEdit && <Button asChild className="w-full"><a href={editHref}><Pencil size={14} />{t("common.edit")}</a></Button>}
        meta={m ? [
          { label: t("col.supplierItemCode"), value: m.supplierItemCode || "—" },
          { label: t("col.purchaseUom"), value: `${m.purchaseUom} = ${formatQty(m.conversion, m.baseUom)}` },
          { label: t("col.lastPrice"), value: m.lastPriceMinor == null ? <HiddenValue /> : `${formatMoney(m.lastPriceMinor, m.currency)} / ${m.purchaseUom}` },
          { label: t("mapping.landedBase"), value: perBase == null ? <HiddenValue /> : `${formatMoney(perBase)} / ${m.baseUom}` },
          { label: t("col.moq"), value: formatQty(m.moq, m.purchaseUom) },
          { label: t("col.leadTime"), value: t("supplier.leadDays", { n: m.leadTimeDays }) },
          { label: t("col.validTill"), value: formatDate(m.validTill) },
        ] : []}
        tabs={m ? [
          {
            value: "overview", label: t("tab.overview"),
            content: (
              <div className="space-y-5">
                {item.data && <div><h3 className="proc-subhead">{t("mapping.stock")}</h3><StockLine item={item.data} /></div>}
                <div>
                  <h3 className="proc-subhead">{t("mapping.otherSuppliers")}</h3>
                  <div className="desktop-table"><table>
                    <thead><tr><th>{t("col.supplier")}</th><th className="text-end">{t("col.lastPrice")}</th><th className="text-end">{t("mapping.landedBase")}</th><th className="text-end">{t("col.leadTime")}</th><th /></tr></thead>
                    <tbody>{(others.data?.results ?? []).map((o) => {
                      const aed = o.lastPriceMinor != null && fx.data ? fxToAed(pricePerBaseUom(o.lastPriceMinor, o.conversion), fx.data[o.currency]) : null;
                      return (
                        <tr key={o.id} aria-current={o.id === m.id ? "true" : undefined} className={o.id === m.id ? "bg-muted/40" : undefined}>
                          <td><a className="order-link" href={`#${procurementPath("item-supplier-mapping", o.id)}`}>{o.supplierName}</a></td>
                          <td className="text-end tabular-nums">{o.lastPriceMinor == null ? <HiddenValue /> : `${formatMoney(o.lastPriceMinor, o.currency)} / ${o.purchaseUom}`}</td>
                          <td className="text-end tabular-nums">{aed == null ? <HiddenValue /> : `${formatMoney(aed)} / ${o.baseUom}`}</td>
                          <td className="text-end">{t("supplier.leadDays", { n: o.leadTimeDays })}</td>
                          <td>{o.preferred && <StatusChip status="Preferred" label={t("mapping.preferred")} />} {o.expired && <StatusChip status="Expired" label={t("mapping.expired")} />}</td>
                        </tr>
                      );
                    })}</tbody>
                  </table></div>
                </div>
              </div>
            ),
          },
          { value: "activity", label: t("tab.activity"), content: <AuditTrail entries={m.activity} /> },
        ] : []}
        printView={m && <PrintSheet title={t("print.mapping")} code={`${m.itemCode} / ${m.supplierCode}`} meta={[
          { label: t("col.item"), value: `${m.itemCode} ${m.itemName}` }, { label: t("col.supplier"), value: m.supplierName },
          { label: t("col.purchaseUom"), value: `${m.purchaseUom} = ${formatQty(m.conversion, m.baseUom)}` },
          { label: t("col.lastPrice"), value: m.lastPriceMinor == null ? "—" : formatMoney(m.lastPriceMinor, m.currency) },
          { label: t("col.validTill"), value: formatDate(m.validTill) }, { label: t("col.leadTime"), value: t("supplier.leadDays", { n: m.leadTimeDays }) },
        ]} />}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("mapping.deleteTitle", { n: 1 })}
        description={t("mapping.deleteBody")}
        confirmLabel={t("common.delete")}
        danger
        onConfirm={async () => { await actions.remove.mutateAsync(id); navigate(procurementPath("item-supplier-mapping")); }}
      />
    </>
  );
}
