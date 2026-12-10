import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, PackageCheck } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { CardSkeleton, DataState } from "../../../../components/ui/async-state";
import { isConflict } from "../../api/http";
import { ConfirmDialog } from "../../components/Dialogs";
import { ConflictBanner } from "../../components/DocDetail";
import { DocumentsTab } from "../../components/DocumentsTab";
import { Banner, Field, FormSection } from "../../components/Field";
import { navigate, useSearchParams } from "../../hooks/use-route";
import { formatQty } from "../../lib/format";
import { procurementPath } from "../../routes";
import { receiptApi, type OpenOrder, type Receipt } from "./api";
import { useReceipt } from "./shared";
import { t } from "./i18n";

const BIG = "proc-input !min-h-14 !text-2xl font-semibold tabular-nums";

/** New receipt (`number` absent) or a saved draft, where photos are added and it is posted. */
export function ReceiptForm({ number }: { number?: string }) {
  const [params, setParams] = useSearchParams();
  const draft = useReceipt(number);
  // Bumped only when the user asks to reload, so a rejected post keeps its message on screen.
  const [loaded, setLoaded] = useState(0);
  const orders = useQuery({ queryKey: ["purchase", "receipts", "open-orders"], queryFn: receiptApi.openOrders });

  if (orders.isPending || (number && draft.isPending)) return <div className="proc-page"><CardSkeleton /></div>;
  if (orders.isError || draft.isError) {
    return <div className="dashboard-card"><DataState error onRetry={() => { void orders.refetch(); if (number) void draft.refetch(); }} title={t("rcv.title")} /></div>;
  }
  const poNumber = draft.data?.po_number ?? params.get("po") ?? "";
  const order = orders.data.find((o) => o.number === poNumber);
  const back = number ? procurementPath("receiving", number) : procurementPath("receiving");

  if (draft.data && (!draft.data.actions.includes("edit") || !order)) return <Banner tone="warning">{t("rcv.notEditable")}</Banner>;
  return (
    <div className="proc-page">
      <a href={`#${back}`} className="proc-back"><ArrowLeft size={14} className="rtl:rotate-180" />{t("rcv.close")}</a>
      <h2 className="proc-detail-h">{draft.data?.number ?? t("rcv.new")}</h2>
      {!number && (
        <section className="dashboard-card">
          {orders.data.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">{t("rcv.noOpenPo")}</p> : (
            <Field label={t("rcv.pickPo")} required>
              <select className="proc-select !min-h-14 !text-base" value={order?.number ?? ""} onChange={(e) => setParams({ po: e.target.value || null })}>
                <option value="">{t("rcv.choosePo")}</option>
                {orders.data.map((o) => <option key={o.number} value={o.number}>{o.number} · {o.supplier} · {o.lines.map((l) => l.sku).join(", ")}</option>)}
              </select>
            </Field>
          )}
        </section>
      )}
      {order && <Editor key={`${order.number}-${loaded}`} order={order} receipt={draft.data} reload={() => void draft.refetch().then(() => setLoaded((n) => n + 1))} />}
    </div>
  );
}

function Editor({ order, receipt, reload }: { order: OpenOrder; receipt?: Receipt; reload: () => void }) {
  const qc = useQueryClient();
  const [head, setHead] = useState({
    supplier_dn_no: receipt?.supplier_dn_no ?? "", vehicle_no: receipt?.vehicle_no ?? "",
    driver: receipt?.driver ?? "", over_reason: receipt?.over_reason ?? "",
  });
  const [lines, setLines] = useState(() => order.lines.map((l) => {
    const saved = receipt?.lines.find((x) => x.po_line === l.po_line);
    return {
      po_line: l.po_line,
      // A new receipt assumes everything still due has arrived.
      qty: receipt ? String(saved?.qty ?? 0) : String(l.balance),
      batch: saved?.batch ?? "", packages: saved?.packages?.toString() ?? "",
      net_weight: saved?.net_weight?.toString() ?? "", remarks: saved?.remarks ?? "",
    };
  }));
  const [confirm, setConfirm] = useState(false);
  const over = order.lines.some((l) => Number(lines.find((x) => x.po_line === l.po_line)?.qty) > l.balance * 1.02);
  const missingBatch = order.lines.some((l) => {
    const entry = lines.find((x) => x.po_line === l.po_line)!;
    return l.batch_tracked && Number(entry.qty) > 0 && !entry.batch.trim();
  });
  const nothing = !lines.some((l) => Number(l.qty) > 0);

  const body = () => ({
    ...head,
    lines: lines.map((l) => ({ ...l, qty: l.qty || "0", packages: l.packages ? Number(l.packages) : null, net_weight: l.net_weight || null })),
  });
  const save = useMutation({
    mutationFn: async (thenPost: boolean) => {
      const saved = receipt ? await receiptApi.update(receipt.number, receipt.version, body()) : await receiptApi.create(order.number, body());
      return thenPost ? receiptApi.post(saved.number, saved.version) : saved;
    },
    onSuccess: async (saved) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ["purchase"] }), qc.invalidateQueries({ queryKey: ["inventory"] })]);
      navigate(saved.status === "DRAFT" ? procurementPath("receiving", saved.number, "edit") : procurementPath("receiving", saved.number));
    },
    // A failed post still saved the draft, so fetch its new version.
    onError: (e) => { if (receipt && !isConflict(e)) void qc.invalidateQueries({ queryKey: ["purchase", "receipts"] }); },
  });
  const set = (key: keyof typeof head) => (e: { target: { value: string } }) => setHead({ ...head, [key]: e.target.value });
  const setLine = (id: number, key: string, value: string) => setLines((all) => all.map((l) => (l.po_line === id ? { ...l, [key]: value } : l)));

  return (
    <>
      {save.error && (isConflict(save.error)
        ? <ConflictBanner onReload={() => { save.reset(); reload(); }} />
        : <Banner tone="danger">{save.error.message}</Banner>)}
      {receipt?.warnings.map((w) => <Banner key={w} tone="warning">{w}</Banner>)}

      <FormSection title={t("rcv.header")} description={`${order.number} · ${order.supplier}`}>
        <Field label={t("rcv.dn")}><input className="proc-input" maxLength={60} value={head.supplier_dn_no} onChange={set("supplier_dn_no")} /></Field>
        <Field label={t("rcv.vehicle")}><input className="proc-input" maxLength={30} value={head.vehicle_no} onChange={set("vehicle_no")} /></Field>
        <Field label={t("rcv.driver")}><input className="proc-input" maxLength={80} value={head.driver} onChange={set("driver")} /></Field>
      </FormSection>

      {order.lines.map((source) => {
        const line = lines.find((l) => l.po_line === source.po_line)!;
        const text = (key: "batch" | "packages" | "net_weight" | "remarks", type = "text") => (
          <input type={type} min={type === "number" ? "0" : undefined} step={key === "net_weight" ? "0.001" : undefined} className="proc-input" value={line[key]} onChange={(e) => setLine(source.po_line, key, e.target.value)} />
        );
        return (
          <FormSection key={source.po_line} title={`${source.sku} — ${source.name}`} description={t("rcv.due", { qty: formatQty(source.balance, source.purchase_uom) })}>
            <Field label={t("rcv.qty", { uom: source.purchase_uom })} required>
              <input type="number" inputMode="decimal" min="0" step="0.001" className={BIG} value={line.qty} onChange={(e) => setLine(source.po_line, "qty", e.target.value)} />
            </Field>
            <Field label={t("rcv.batch")} required={source.batch_tracked}>{text("batch")}</Field>
            <Field label={t("rcv.packages")}>{text("packages", "number")}</Field>
            <Field label={t("rcv.weight")}>{text("net_weight", "number")}</Field>
            <Field label={t("rcv.remarks")} wide>{text("remarks")}</Field>
          </FormSection>
        );
      })}

      {over && (
        <FormSection title={t("rcv.overTitle")}>
          <Field label={t("rcv.overReason")} required wide><input className="proc-input" maxLength={255} value={head.over_reason} onChange={set("over_reason")} /></Field>
        </FormSection>
      )}

      {receipt && (
        <section className="dashboard-card">
          <h3 className="proc-subhead">{t("rcv.photos")}</h3>
          <DocumentsTab ownerType="RECEIPT" ownerId={receipt.number} canUpload />
        </section>
      )}

      <div className="proc-form-bar justify-end">
        <div className="flex gap-2">
          {receipt ? (
            <>
              <Button type="button" variant="outline" disabled={save.isPending || nothing} onClick={() => save.mutate(false)}>{t("rcv.saveDraft")}</Button>
              <Button type="button" disabled={save.isPending || nothing || missingBatch} onClick={() => setConfirm(true)}><PackageCheck size={15} />{t("rcv.post")}</Button>
            </>
          ) : (
            <Button type="button" disabled={save.isPending || nothing} onClick={() => save.mutate(false)}>{t("rcv.toPhotos")}</Button>
          )}
        </div>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={t("rcv.post")} description={t("rcv.postBody")} confirmLabel={t("rcv.post")}
        onConfirm={() => { setConfirm(false); save.mutate(true); }} />
    </>
  );
}
