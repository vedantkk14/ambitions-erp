import { useState } from "react";
import { Ban, ClipboardCheck, Pencil } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { isConflict } from "../../api/http";
import { ReasonDialog } from "../../components/Dialogs";
import { AuditTrail, ConflictBanner, DocDetail } from "../../components/DocDetail";
import { DocumentsTab } from "../../components/DocumentsTab";
import { Banner } from "../../components/Field";
import { formatDate, formatQty } from "../../lib/format";
import { procurementPath } from "../../routes";
import { t as qc } from "../inspection/i18n";
import { allowed } from "../po/api";
import { usePrMutation } from "../requisitions/shared";
import { receiptApi, type Receipt } from "./api";
import { ReceiptChip, useReceipt } from "./shared";
import { t } from "./i18n";

function Lines({ receipt }: { receipt: Receipt }) {
  return (
    <ul className="proc-line-cards">
      {receipt.lines.map((l) => (
        <li key={l.id} className="!block text-[12px]">
          <div className="flex flex-wrap justify-between gap-2">
            <b className="font-medium">{l.sku} — {l.name}</b>
            <span className="text-base font-semibold tabular-nums">{formatQty(l.qty, l.purchase_uom)}</span>
          </div>
          <p className="text-muted-foreground">
            {[
              l.purchase_uom !== l.stock_uom && `${t("rcv.inStock")} ${formatQty(l.stock_qty, l.stock_uom)}`,
              l.batch && `${t("rcv.batch")} ${l.batch}`,
              l.packages != null && `${t("rcv.packages")} ${l.packages}`,
              l.net_weight != null && `${t("rcv.weight")} ${l.net_weight}`,
              l.remarks,
            ].filter(Boolean).join(" · ")}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function ReceiptDetail({ id }: { id: string }) {
  const query = useReceipt(id);
  const receipt = query.data;
  const [cancelling, setCancelling] = useState(false);
  const action = usePrMutation((reason: string) => receiptApi.cancel(id, receipt!.version, reason));
  const editHref = `#${procurementPath("receiving", id, "edit")}`;
  const inspection = receipt?.inspection;
  const inspectHref = inspection
    ? `#${procurementPath("inspection", inspection.number)}`
    : `#${procurementPath("inspection", "new")}?receipt=${id}`;
  const canInspect = receipt?.status === "POSTED" && !inspection && allowed("qc.inspect");
  const buttons = receipt && (
    <>
      {canInspect && <Button size="sm" asChild><a href={inspectHref}><ClipboardCheck size={13} />{qc("qc.inspect")}</a></Button>}
      {receipt.actions.includes("edit") && <Button size="sm" asChild><a href={editHref}><Pencil size={13} />{t("rcv.edit")}</a></Button>}
      {receipt.actions.includes("cancel") && <Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => setCancelling(true)}><Ban size={13} />{t("rcv.cancel")}</Button>}
    </>
  );
  return (
    <>
      <DocDetail
        backHref={`#${procurementPath("receiving")}`}
        backLabel={t("rcv.title")}
        isPending={query.isPending}
        isError={query.isError}
        onRetry={() => query.refetch()}
        code={receipt?.number}
        title={receipt?.supplier ?? ""}
        status={receipt && <ReceiptChip tab={receipt.tab} />}
        banner={receipt && (
          <>
            {action.error && (isConflict(action.error)
              ? <ConflictBanner onReload={() => { action.reset(); void query.refetch(); }} />
              : <Banner tone="danger">{action.error.message}</Banner>)}
            {receipt.warnings.map((w) => <Banner key={w} tone="warning">{w}</Banner>)}
            {receipt.tab === "PENDING" && !inspection && <Banner tone="info">{t("rcv.inQc")}</Banner>}
            {inspection && (
              <Banner tone={inspection.result === "PASS" ? "success" : inspection.result === "FAIL" ? "danger" : inspection.result ? "warning" : "info"}
                action={<Button size="sm" variant="outline" asChild><a href={inspectHref}>{qc(inspection.status === "DRAFT" ? "qc.continue" : "qc.open")}</a></Button>}>
                <p className="font-medium">{qc("qc.summary", { number: inspection.number, result: inspection.result ? qc(`qc.result.${inspection.result}`) : qc("qc.tab.PENDING") })}</p>
                {inspection.status === "COMPLETED" && <p className="text-[12px]">{qc("qc.qtyLine", { accepted: inspection.accepted, rejected: inspection.rejected, hold: inspection.hold })}</p>}
              </Banner>
            )}
            {receipt.over_reason && <Banner tone="warning">{t("rcv.over", { reason: receipt.over_reason })}</Banner>}
            {receipt.status === "CANCELLED" && <Banner tone="warning">{t("rcv.cancelled", { reason: receipt.cancel_reason })}</Banner>}
          </>
        )}
        actions={buttons}
        primaryAction={receipt && (receipt.actions.length > 0 || canInspect) ? <div className="flex gap-2">{buttons}</div> : undefined}
        meta={receipt ? [
          { label: t("rcv.po"), value: <a className="order-link" href={`#${procurementPath("purchase-orders", receipt.po_number)}`}>{receipt.po_number}</a> },
          { label: t("rcv.when"), value: formatDate(receipt.received_at) },
          { label: t("rcv.by"), value: receipt.received_by },
          { label: t("rcv.dn"), value: receipt.supplier_dn_no || "—" },
          { label: t("rcv.vehicle"), value: receipt.vehicle_no || "—" },
          { label: t("rcv.driver"), value: receipt.driver || "—" },
          { label: t("rcv.location"), value: receipt.location || "—" },
        ] : []}
        tabs={receipt ? [
          { value: "lines", label: t("rcv.tab.lines"), count: receipt.lines.length, content: <Lines receipt={receipt} /> },
          { value: "documents", label: t("rcv.tab.documents"), content: <DocumentsTab ownerType="RECEIPT" ownerId={receipt.number} canUpload={allowed("receiving.create") && receipt.status !== "CANCELLED"} /> },
          { value: "activity", label: t("rcv.tab.activity"), content: <AuditTrail entries={[...receipt.events].reverse()} /> },
        ] : []}
      />
      {receipt && (
        <ReasonDialog open={cancelling} onOpenChange={setCancelling} title={t("rcv.cancel")} label={t("rcv.reason")} confirmLabel={t("rcv.cancel")}
          onConfirm={async (reason) => { setCancelling(false); action.mutate(reason); }} />
      )}
    </>
  );
}
