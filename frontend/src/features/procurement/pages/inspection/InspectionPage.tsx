import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Warehouse } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { CardSkeleton, DataState } from "../../../../components/ui/async-state";
import { isConflict } from "../../api/http";
import { AuditTrail, ConflictBanner, DocDetail } from "../../components/DocDetail";
import { DocumentsTab } from "../../components/DocumentsTab";
import { Banner, Field } from "../../components/Field";
import { formatDate, formatQty } from "../../lib/format";
import { procurementPath } from "../../routes";
import { t as grn } from "../grn/i18n";
import { allowed } from "../po/api";
import { usePrMutation } from "../requisitions/shared";
import { inspectionApi, type Inspection, type InspectionLine } from "./api";
import { InspectForm } from "./InspectForm";
import { inspectionKey, QueueChip, ResultChip } from "./shared";
import { t } from "./i18n";

function HoldCard({ line, busy, onSave }: { line: InspectionLine; busy: boolean; onSave: (accept: string, reject: string, reason: string) => void }) {
  const [accept, setAccept] = useState("");
  const [reject, setReject] = useState("");
  const [reason, setReason] = useState("");
  const total = Number(accept) + Number(reject);
  const ready = total > 0 && total <= line.qty_hold && (!Number(reject) || reason.trim().length >= 5);
  const qty = (value: string, change: (v: string) => void) => (
    <input type="number" inputMode="decimal" min="0" step="0.001" className="proc-input !min-h-14 !text-2xl font-semibold" value={value} onChange={(e) => change(e.target.value)} />
  );
  return (
    <div className="mt-3 grid gap-3 md:grid-cols-2">
      <p className="col-span-full text-[13px] font-medium">{t("qc.reinspect")} · {t("qc.held", { qty: line.qty_hold, uom: line.uom })}</p>
      <Field label={t("qc.acceptNow")}>{qty(accept, setAccept)}</Field>
      <Field label={t("qc.rejectNow")}>{qty(reject, setReject)}</Field>
      {Number(reject) > 0 && (
        <Field label={t("qc.rejectReason")} required className="col-span-full">
          <input className="proc-input" maxLength={255} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}
      <div className="col-span-full"><Button className="proc-tap" disabled={!ready || busy} onClick={() => onSave(accept || "0", reject || "0", reason.trim())}>{t("qc.saveDecision")}</Button></div>
    </div>
  );
}

function Lines({ inspection, busy, resolve }: { inspection: Inspection; busy: boolean; resolve: (id: number, accept: string, reject: string, reason: string) => void }) {
  return (
    <ul className="proc-line-cards">
      {inspection.lines.map((l) => (
        <li key={l.id} className="!block text-[12px]">
          <div className="flex flex-wrap justify-between gap-2">
            <b className="font-medium">{l.sku} — {l.name}</b>
            <span className="tabular-nums">{t("qc.received")} {formatQty(l.received, l.uom)}</span>
          </div>
          <p className="mt-1 text-[13px]">{t("qc.qtyLine", { accepted: formatQty(l.qty_accepted, l.uom), rejected: formatQty(l.qty_rejected, l.uom), hold: formatQty(l.qty_hold, l.uom) })}</p>
          {l.reason && <p className="text-muted-foreground">{l.reason}</p>}
          {l.checks.map((c) => (
            <p key={c.parameter} className={c.passed === false ? "font-medium text-[#b4441f]" : "text-muted-foreground"}>
              {c.name}: {c.value} {c.unit}{c.passed === false && ` — ${t("qc.outOfRange")}`}
            </p>
          ))}
          {l.mtc_attached && <p className="text-muted-foreground">{t("qc.mtc")}</p>}
          {l.returns.length > 0 && (
            <p className="flex flex-wrap gap-2 text-muted-foreground">
              {t("qc.returns")}
              {l.returns.map((n) => <a key={n} className="order-link" href={`#${procurementPath("grn", "returns", n)}`}>{n}</a>)}
            </p>
          )}
          {inspection.actions.includes("resolve") && l.qty_hold > 0 && (
            <HoldCard key={`${l.id}-${inspection.version}`} line={l} busy={busy} onSave={(a, r, why) => resolve(l.id, a, r, why)} />
          )}
        </li>
      ))}
    </ul>
  );
}

/** A draft opens as the inspect screen; a completed one as a record. */
export function InspectionPage({ id }: { id: string }) {
  const query = useQuery({ queryKey: [...inspectionKey, "detail", id], queryFn: () => inspectionApi.get(id) });
  // Bumped only on an explicit reload, so a rejected save keeps what was typed.
  const [loaded, setLoaded] = useState(0);
  const inspection = query.data;
  const action = usePrMutation((fn: () => Promise<unknown>) => fn());

  if (query.isPending) return <div className="proc-page"><CardSkeleton /></div>;
  if (query.isError || !inspection) return <div className="dashboard-card"><DataState error onRetry={() => query.refetch()} title={t("qc.title")} /></div>;
  if (inspection.actions.includes("edit")) {
    return <InspectForm key={loaded} inspection={inspection} reload={() => void query.refetch().then(() => setLoaded((n) => n + 1))} />;
  }

  const grnReady = inspection.status === "COMPLETED" && allowed("grn.post")
    && inspection.lines.every((l) => !l.qty_hold) && inspection.lines.some((l) => l.qty_accepted > 0);

  return (
    <DocDetail
      backHref={`#${procurementPath("inspection")}`}
      backLabel={t("qc.title")}
      code={inspection.number}
      title={inspection.supplier}
      status={<QueueChip tab={inspection.tab} />}
      badges={inspection.result ? <ResultChip result={inspection.result} /> : undefined}
      banner={<>
        {action.error && (isConflict(action.error)
          ? <ConflictBanner onReload={() => { action.reset(); void query.refetch(); }} />
          : <Banner tone="danger">{action.error.message}</Banner>)}
        {inspection.blocked && inspection.tab !== "COMPLETED" && <Banner tone="info">{inspection.blocked}</Banner>}
      </>}
      actions={grnReady && (
        <Button size="sm" asChild>
          <a href={`#${procurementPath("grn", "new")}?inspection=${inspection.number}`}><Warehouse size={13} />{grn("grn.open")}</a>
        </Button>
      )}
      meta={[
        { label: t("qc.receipt"), value: <a className="order-link" href={`#${procurementPath("receiving", inspection.receipt_number)}`}>{inspection.receipt_number}</a> },
        { label: t("qc.po"), value: <a className="order-link" href={`#${procurementPath("purchase-orders", inspection.po_number)}`}>{inspection.po_number}</a> },
        { label: t("qc.receivedBy"), value: inspection.received_by },
        { label: t("qc.inspector"), value: inspection.inspector || "—" },
        { label: t("qc.when"), value: formatDate(inspection.inspected_at) },
      ]}
      tabs={[
        {
          value: "lines", label: t("qc.tab.lines"), count: inspection.lines.length,
          content: <Lines inspection={inspection} busy={action.isPending}
            resolve={(lineId, accept, reject, reason) => action.mutate(() => inspectionApi.resolve(inspection.number, inspection.version, [{ id: lineId, qty_accepted: accept, qty_rejected: reject, reason }]))} />,
        },
        { value: "documents", label: t("qc.tab.documents"), content: <DocumentsTab ownerType="INSPECTION" ownerId={inspection.number} canUpload={allowed("qc.inspect")} /> },
        { value: "activity", label: t("qc.tab.activity"), content: <AuditTrail entries={[...inspection.events].reverse()} /> },
      ]}
    />
  );
}
