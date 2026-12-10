import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Ban, Check, PackageCheck, Pencil, Send, X } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { Modal } from "../../../../components/ui/dialog";
import { DataState } from "../../../../components/ui/async-state";
import { formatStockQty } from "../../../inventory/components";
import { ApiError, isConflict } from "../../api/http";
import { ConfirmDialog, ReasonDialog } from "../../components/Dialogs";
import { AuditTrail, ConflictBanner, DocDetail, PrintSheet } from "../../components/DocDetail";
import { Banner } from "../../components/Field";
import { StatusChip } from "../../components/StatusChip";
import { useIsMobile } from "../../hooks/use-media";
import { formatDate, formatMoney } from "../../lib/format";
import { procurementPath } from "../../routes";
import { requisitionsApi, type PrAction, type PrLine, type Requisition } from "./api";
import { PastChip, prKey, PrStatusChip, SourceChip, usePrMutation, useRequisition } from "./shared";
import { t } from "./i18n";
import "../../../inventory/inventory.css";

const mrHref = (number: string) => `#inventory/material-requests?mr=${encodeURIComponent(number)}`;
const sources = (line: PrLine) => [...new Set(line.shortages.map((s) => s.source_id))];

function LinesTable({ pr }: { pr: Requisition }) {
  return (
    <div className="proc-line-table overflow-x-auto">
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-start text-muted-foreground">
            {[t("pr.item"), t("pr.qty"), t("pr.requiredBy"), t("pr.rate"), t("pr.amount"), t("pr.source")].map((h) => <th key={h} scope="col" className="text-start">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {pr.lines.map((l) => (
            <tr key={l.id}>
              <td><b className="font-medium">{l.sku}</b><span className="block text-[11px] text-muted-foreground">{l.name}</span></td>
              <td className="tabular-nums">
                {formatStockQty(l.qty, l.uom)}
                {l.shortage_qty > 0 && l.qty > l.shortage_qty && <span className="block"><StatusChip status="extra" tone="warning" label={t("pr.extra", { qty: formatStockQty(l.qty - l.shortage_qty, l.uom) })} /></span>}
              </td>
              <td>{formatDate(l.required_by)} <PastChip date={l.required_by} /></td>
              <td className="tabular-nums">{formatMoney(l.est_rate)}</td>
              <td className="tabular-nums">{formatMoney(l.est_amount)}</td>
              <td>
                <SourceChip source={l.source} />
                {sources(l).map((s) => <a key={s} className="order-link block" href={mrHref(s)}>{s}</a>)}
                {l.rfq_number && <a className="order-link block" href={`#${procurementPath("rfqs", l.rfq_number)}`}>{l.rfq_number}</a>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Phone layout; printing always uses the table. */
function LineCards({ pr }: { pr: Requisition }) {
  return (
    <ul className="proc-line-cards">
      {pr.lines.map((l) => (
        <li key={l.id}>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{l.sku} · {l.name}</p>
            <p className="text-[12px] tabular-nums">{formatStockQty(l.qty, l.uom)} · {formatMoney(l.est_amount)}</p>
            <p className="text-[11px] text-muted-foreground">{t("pr.requiredBy")} {formatDate(l.required_by)}</p>
            <p className="mt-1 flex flex-wrap items-center gap-2">
              <SourceChip source={l.source} /><PastChip date={l.required_by} />
              {l.shortage_qty > 0 && l.qty > l.shortage_qty && <StatusChip status="extra" tone="warning" label={t("pr.extra", { qty: formatStockQty(l.qty - l.shortage_qty, l.uom) })} />}
              {sources(l).map((s) => <a key={s} className="order-link" href={mrHref(s)}>{s}</a>)}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Chain({ pr }: { pr: Requisition }) {
  const rows = pr.lines.flatMap((l) => l.shortages.map((s) => ({ ...s, line: l })));
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">{t("pr.noChain")}</p>;
  return (
    <ul className="inv-stockcard">
      {rows.map((r) => (
        <li key={`${r.line.id}-${r.shortage_id}`} className="items-center">
          <span className="flex items-center gap-2">
            <a className="order-link" href={mrHref(r.source_id)}>{r.source_id}</a>
            <ArrowRight size={13} aria-hidden="true" className="rtl:rotate-180" />
            <b className="font-medium">{pr.number}</b>
          </span>
          <span className="tabular-nums">{r.line.sku} · {formatStockQty(r.qty, r.line.uom)}</span>
        </li>
      ))}
    </ul>
  );
}

function RecheckDialog({ pr, open, onClose }: { pr: Requisition; open: boolean; onClose: () => void }) {
  const query = useQuery({ queryKey: [...prKey, "recheck", pr.number, pr.version], queryFn: () => requisitionsApi.recheck(pr.number), enabled: open, gcTime: 0 });
  const lock = usePrMutation((lineId: number) => requisitionsApi.lockInstead(pr.number, pr.version, lineId));
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} title={t("pr.recheck")} sheet>
      {lock.isError && <Banner tone="danger">{lock.error.message}</Banner>}
      {query.isPending ? <div className="skeleton h-20" />
        : query.isError ? <DataState error onRetry={() => query.refetch()} />
        : !query.data.length ? <p className="py-4 text-center text-sm text-muted-foreground">{t("pr.recheckNone")}</p>
        : (
          <ul className="inv-stockcard">
            {query.data.map((r) => (
              <li key={r.line_id} className="flex-wrap items-center">
                <span><b className="font-medium">{r.sku}</b><span className="block text-[11px] text-muted-foreground">{t("pr.recheckLine", { short: formatStockQty(r.shortage, r.uom), free: formatStockQty(r.available, r.uom) })}</span></span>
                <Button size="sm" disabled={lock.isPending} onClick={() => lock.mutate(r.line_id)}>{t("pr.lockInstead", { qty: formatStockQty(r.lockable, r.uom) })}</Button>
              </li>
            ))}
          </ul>
        )}
      <div className="proc-dialog-actions"><Button variant="outline" onClick={onClose}>{t("pr.done")}</Button></div>
    </Modal>
  );
}

export function RequisitionDetail({ id }: { id: string }) {
  const isMobile = useIsMobile();
  const query = useRequisition(id);
  const pr = query.data;
  const [dialog, setDialog] = useState<"reject" | "cancel" | "recheck" | null>(null);
  const act = usePrMutation((v: { action: "submit" | "approve" | "cancel" }) => requisitionsApi.act(id, v.action, pr!.version));
  const reject = usePrMutation((reason: string) => requisitionsApi.reject(id, pr!.version, reason));
  const failed = act.error ?? reject.error;
  const can = (a: PrAction) => !!pr?.actions.includes(a);
  const run = (action: "submit" | "approve" | "cancel") => act.mutateAsync({ action }).catch(() => undefined);

  // `wide` renders the sticky mobile bar; the header copies are hidden there.
  const decisions = (wide: boolean) => {
    const cls = wide ? "flex-1" : "max-md:!hidden";
    return (
      <>
        {can("reject") && <Button variant="outline" size="sm" className={cls} onClick={() => setDialog("reject")}><X size={13} />{t("pr.reject")}</Button>}
        {can("approve") && <Button size="sm" className={cls} disabled={act.isPending} onClick={() => run("approve")}><Check size={13} />{t("pr.approve")}</Button>}
        {can("submit") && <Button size="sm" className={cls} disabled={act.isPending} onClick={() => run("submit")}><Send size={13} />{t("pr.submit")}</Button>}
      </>
    );
  };

  return (
    <>
      <DocDetail
        backHref={`#${procurementPath("requisitions")}`}
        backLabel={t("pr.title")}
        isPending={query.isPending}
        isError={query.isError}
        onRetry={() => query.refetch()}
        code={pr?.number}
        title={pr ? pr.purpose || pr.items.join(", ") : ""}
        status={pr && <PrStatusChip status={pr.status} />}
        banner={pr && (
          <>
            {failed && (isConflict(failed)
              ? <ConflictBanner onReload={() => { act.reset(); reject.reset(); void query.refetch(); }} />
              : <Banner tone="danger">{(failed as ApiError).message}</Banner>)}
            {pr.status === "REJECTED" && <Banner tone="danger">{t("pr.rejected", { reason: pr.reject_reason })}</Banner>}
            {pr.approval_block && <Banner tone="info">{pr.approval_block}</Banner>}
          </>
        )}
        actions={pr && <>
          {can("recheck") && <Button variant="outline" size="sm" onClick={() => setDialog("recheck")}><PackageCheck size={13} />{t("pr.recheck")}</Button>}
          {can("edit") && <Button variant="outline" size="sm" asChild><a href={`#${procurementPath("requisitions", id, "edit")}`}><Pencil size={13} />Edit</a></Button>}
          {can("cancel") && <Button variant="ghost" size="sm" onClick={() => setDialog("cancel")}><Ban size={13} />{t("pr.cancel")}</Button>}
          {decisions(false)}
        </>}
        primaryAction={pr && (can("submit") || can("approve") || can("reject")) && decisions(true)}
        meta={pr ? [
          { label: t("pr.requester"), value: pr.requested_by },
          { label: t("pr.department"), value: pr.department || "—" },
          { label: t("pr.priority"), value: pr.priority },
          { label: t("pr.requiredBy"), value: <>{formatDate(pr.required_by)} <PastChip date={pr.required_by} /></> },
          { label: t("pr.total"), value: formatMoney(pr.est_total) },
          ...(pr.submitted_at ? [{ label: t("pr.submittedBy"), value: `${pr.submitted_by} · ${formatDate(pr.submitted_at)}` }] : []),
          ...(pr.approved_at ? [{ label: t("pr.approvedBy"), value: `${pr.approved_by} · ${formatDate(pr.approved_at)}` }] : []),
        ] : []}
        tabs={pr ? [
          { value: "lines", label: t("pr.tabLines"), count: pr.lines.length, content: isMobile ? <LineCards pr={pr} /> : <LinesTable pr={pr} /> },
          { value: "chain", label: t("pr.tabChain"), content: <Chain pr={pr} /> },
          { value: "activity", label: t("pr.tabActivity"), content: <AuditTrail entries={[...pr.events].reverse()} /> },
        ] : []}
        printView={pr && (
          <PrintSheet title="Purchase Requisition" code={pr.number} meta={[
            { label: t("pr.requester"), value: pr.requested_by },
            { label: t("pr.department"), value: pr.department || "—" },
            { label: t("pr.requiredBy"), value: formatDate(pr.required_by) },
            { label: t("pr.total"), value: formatMoney(pr.est_total) },
            { label: t("pr.purpose"), value: pr.purpose || "—" },
          ]}>
            <LinesTable pr={pr} />
          </PrintSheet>
        )}
      />
      {pr && <>
        <ReasonDialog open={dialog === "reject"} onOpenChange={(o) => !o && setDialog(null)} title={t("pr.rejectTitle")} label={t("pr.reason")} confirmLabel={t("pr.reject")}
          onConfirm={async (reason) => { await reject.mutateAsync(reason).catch(() => undefined); setDialog(null); }} />
        <ConfirmDialog open={dialog === "cancel"} onOpenChange={(o) => !o && setDialog(null)} title={t("pr.cancelTitle")} description={t("pr.cancelBody")} confirmLabel={t("pr.cancel")} danger
          onConfirm={async () => { await run("cancel"); setDialog(null); }} />
        <RecheckDialog pr={pr} open={dialog === "recheck"} onClose={() => setDialog(null)} />
      </>}
    </>
  );
}
