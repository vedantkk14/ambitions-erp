import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Ban, Check, Download, PackageCheck, Pencil, Send, Undo2, X } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { saveFile } from "../../components/documents-api";
import { isConflict } from "../../api/http";
import { ConfirmDialog, ReasonDialog } from "../../components/Dialogs";
import { AuditTrail, ConflictBanner, DocDetail, PrintSheet } from "../../components/DocDetail";
import { DocumentsTab } from "../../components/DocumentsTab";
import { Banner } from "../../components/Field";
import { StatusChip } from "../../components/StatusChip";
import { formatDate, formatMoney, formatQty } from "../../lib/format";
import { procurementPath } from "../../routes";
import { usePrMutation } from "../requisitions/shared";
import { mrHref } from "../../../inventory/components";
import { allowed, poApi, type Po, type PoAction, type PoLine } from "./api";
import { OverdueChip, PoChip, poKey, usePo } from "./shared";
import { t } from "./i18n";
import "../../../inventory/inventory.css";

function PriceWarning({ line }: { line: PoLine }) {
  if (!line.price_jump) return null;
  const text = t("po.priceUp", { n: Math.round(line.price_jump * 100) });
  return <span role="img" aria-label={text} title={text} className="inline-flex text-[#957024]"><AlertTriangle size={13} /></span>;
}
const Late = ({ line }: { line: PoLine }) =>
  line.late_by_days > 0 ? <StatusChip status="late" tone="danger" label={t("po.late", { n: line.late_by_days })} /> : null;

function Totals({ po }: { po: Po }) {
  const row = (label: string, value: number, strong = false) => (
    <div className={`flex justify-between gap-6 ${strong ? "font-semibold" : ""}`}><dt>{label}</dt><dd className="tabular-nums">{formatMoney(value, po.currency)}</dd></div>
  );
  return (
    <dl className="ms-auto mt-4 max-w-xs space-y-1 rounded-2xl border p-4 text-[13px]">
      {row(t("po.subtotal"), po.subtotal)}
      {po.discount_total > 0 && row(t("po.discountTotal"), -po.discount_total)}
      {row(t("po.vatTotal"), po.vat_total)}
      {po.other_charges > 0 && row(t("po.charges"), po.other_charges)}
      {row(t("po.total"), po.total, true)}
      {po.currency !== "AED" && (
        <div className="flex justify-between gap-6 text-muted-foreground"><dt>{t("po.totalAed")}</dt><dd className="tabular-nums">{formatMoney(po.total_aed)}</dd></div>
      )}
    </dl>
  );
}

function Lines({ po }: { po: Po }) {
  const price = (l: PoLine) => `${formatMoney(l.unit_price, po.currency)} / ${l.purchase_uom}`;
  return (
    <>
      <div className="desktop-table proc-line-table hidden md:block">
        <table className="w-full">
          <thead><tr>{[t("po.item"), t("po.qty"), t("po.received"), t("po.balance"), t("po.price"), t("po.vat"), t("po.amount"), t("po.expected")].map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {po.lines.map((l) => (
              <tr key={l.id}>
                <td><p className="font-medium">{l.sku}</p><p className="max-w-52 truncate text-[11px] text-muted-foreground">{l.name}</p></td>
                <td className="tabular-nums">{formatQty(l.qty, l.purchase_uom)}</td>
                <td className="tabular-nums">{formatQty(l.qty_received, l.stock_uom)}{l.qty_rejected > 0 && <p className="text-[11px] text-[#b4441f]">{t("po.rejectedQty", { qty: formatQty(l.qty_rejected, l.stock_uom) })}</p>}</td>
                <td className="tabular-nums">{formatQty(l.qty_balance, l.stock_uom)}</td>
                <td><span className="flex items-center gap-1 tabular-nums">{price(l)}<PriceWarning line={l} /></span>{l.discount_pct > 0 && <p className="text-[11px] text-muted-foreground">−{l.discount_pct}%</p>}</td>
                <td>{t(`po.vat.${l.vat_code}`)}</td>
                <td className="tabular-nums">{formatMoney(l.line_total, po.currency)}</td>
                <td><span className="flex flex-wrap items-center gap-1">{formatDate(l.expected_delivery)}<Late line={l} /></span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="proc-line-cards md:hidden">
        {po.lines.map((l) => (
          <li key={l.id} className="!block text-[12px]">
            <div className="flex justify-between gap-2"><b className="font-medium">{l.sku}</b><span className="tabular-nums">{formatMoney(l.line_total, po.currency)}</span></div>
            <p className="flex items-center gap-1">{formatQty(l.qty, l.purchase_uom)} × {price(l)}<PriceWarning line={l} /></p>
            <p className="text-muted-foreground">{t("po.received")} {formatQty(l.qty_received, l.stock_uom)} · {t("po.balance")} {formatQty(l.qty_balance, l.stock_uom)}</p>
            <p className="flex flex-wrap items-center gap-2 text-muted-foreground">{t("po.expected")} {formatDate(l.expected_delivery)}<Late line={l} /></p>
          </li>
        ))}
      </ul>
      <Totals po={po} />
      <Chain po={po} />
    </>
  );
}

/** Where each line came from: material request → requisition → RFQ → this order. */
function Chain({ po }: { po: Po }) {
  const arrow = <ArrowRight size={13} aria-hidden="true" className="rtl:rotate-180" />;
  return (
    <ul className="inv-stockcard mt-4">
      {po.lines.map((l) => (
        <li key={l.id} className="flex-wrap items-center">
          <span className="flex flex-wrap items-center gap-2">
            {l.sources.map((s) => <a key={s} className="order-link" href={mrHref(s)}>{s}</a>)}
            {l.sources.length > 0 && arrow}
            <a className="order-link" href={`#${procurementPath("requisitions", l.pr_number)}`}>{l.pr_number}</a>
            {po.rfq && <>{arrow}<a className="order-link" href={`#${procurementPath("rfqs", po.rfq)}`}>{po.rfq}</a></>}
            {arrow}<b className="font-medium">{po.number}</b>
          </span>
          <span>{l.sku}</span>
        </li>
      ))}
    </ul>
  );
}

function Revisions({ number, version }: { number: string; version: number }) {
  const query = useQuery({ queryKey: [...poKey, "revisions", number, version], queryFn: () => poApi.revisions(number) });
  if (!query.data) return <div className="skeleton h-24" />;
  if (!query.data.length) return <p className="py-6 text-center text-sm text-muted-foreground">{t("po.noRevisions")}</p>;
  return (
    <ol className="proc-audit">
      {[...query.data].reverse().map((r) => (
        <li key={r.revision_no}>
          <span className="proc-audit-dot" aria-hidden="true" />
          <div className="text-[12px]">
            <p><b className="font-medium">{t("po.rev", { n: r.revision_no })}</b> · {r.summary || t("po.noChanges")}</p>
            {r.changes.map((c) => <p key={c} className="text-muted-foreground">{c}</p>)}
            <p className="text-[11px] text-muted-foreground">{r.changed_by} · {formatDate(r.changed_at)}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Printout({ po }: { po: Po }) {
  return (
    <PrintSheet
      title={t("po.print")}
      code={po.revision_no ? `${po.number} · ${t("po.rev", { n: po.revision_no })}` : po.number}
      meta={[
        { label: t("po.supplier"), value: po.supplier },
        { label: t("po.payment"), value: po.payment_terms || "—" },
        { label: t("po.delivery"), value: po.delivery_terms || "—" },
        { label: t("po.location"), value: po.delivery_location || "—" },
        { label: t("po.expected"), value: formatDate(po.expected_delivery) },
        { label: t("po.currency"), value: po.currency },
      ]}
    >
      <div className="desktop-table">
        <table>
          <thead><tr>{[t("po.item"), t("po.qty"), t("po.price"), t("po.discount"), t("po.vat"), t("po.amount")].map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {po.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.sku} — {l.name}</td><td>{formatQty(l.qty, l.purchase_uom)}</td><td>{formatMoney(l.unit_price, po.currency)}</td>
                <td>{l.discount_pct || "—"}</td><td>{t(`po.vat.${l.vat_code}`)}</td><td>{formatMoney(l.line_total, po.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Totals po={po} />
      {po.notes && <p className="mt-4">{po.notes}</p>}
      <p className="mt-12 w-56 border-t border-black pt-1">{t("po.sign")}</p>
    </PrintSheet>
  );
}

type Dialog = "approve" | "send" | "reject" | "cancel" | "short_close" | null;

export function PoDetail({ id }: { id: string }) {
  const query = usePo(id);
  const po = query.data;
  const [dialog, setDialog] = useState<Dialog>(null);
  const action = usePrMutation((fn: () => Promise<unknown>) => fn());
  const run = (fn: () => Promise<unknown>) => { setDialog(null); action.mutate(fn); };
  const busy = action.isPending;
  const sendWarnings = (action.data as Po | undefined)?.send_warnings ?? [];
  const can = (a: PoAction) => !!po?.actions.includes(a);
  const editHref = `#${procurementPath("purchase-orders", id, "edit")}`;
  const blocked = po?.approval_block ?? "";
  const receivable = !!po && ["APPROVED", "SENT", "PARTIALLY_RECEIVED"].includes(po.status) && allowed("receiving.create");

  const buttons: ReactNode = po && (
    <>
      {receivable && <Button size="sm" asChild><a href={`#${procurementPath("receiving", "new")}?po=${po.number}`}><PackageCheck size={13} />{t("po.receive")}</a></Button>}
      {can("submit") && <Button size="sm" disabled={busy} onClick={() => run(() => poApi.act(po.number, "submit", po.version))}><Send size={13} />{t("po.submit")}</Button>}
      {can("approve") && <Button size="sm" disabled={busy || !!blocked} title={blocked || undefined} onClick={() => setDialog("approve")}><Check size={13} />{t("po.approve")}</Button>}
      {can("reject") && <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog("reject")}><X size={13} />{t("po.reject")}</Button>}
      {can("send") && <Button size="sm" variant={po.status === "APPROVED" ? "default" : "outline"} disabled={busy} onClick={() => setDialog("send")}><Send size={13} />{t(po.status === "SENT" ? "po.resend" : "po.send")}</Button>}
      {can("edit") && <Button size="sm" variant="outline" asChild><a href={editHref}><Pencil size={13} />{t("po.edit")}</a></Button>}
      {can("amend") && <Button size="sm" variant="outline" asChild><a href={editHref}><Pencil size={13} />{t("po.amend")}</a></Button>}
      {can("short_close") && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDialog("short_close")}><Undo2 size={13} />{t("po.shortClose")}</Button>}
      {can("cancel") && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDialog("cancel")}><Ban size={13} />{t("po.cancel")}</Button>}
    </>
  );

  const pdf = po && (
    <Button size="sm" variant="outline" onClick={() => run(() => saveFile(`/api/v1/purchase/purchase-orders/${po.number}/pdf/`, `${po.number}.pdf`))}>
      <Download size={13} />{t("po.pdf")}
    </Button>
  );

  const reasonDialog = (which: "reject" | "cancel" | "short_close", title: string, call: "reject" | "cancel" | "short-close") => po && (
    <ReasonDialog open={dialog === which} onOpenChange={(o) => !o && setDialog(null)} title={title} label={t("po.reason")} confirmLabel={title}
      onConfirm={async (reason) => run(() => poApi.actWithReason(po.number, call, po.version, reason))} />
  );

  return (
    <>
      <DocDetail
        backHref={`#${procurementPath("purchase-orders")}`}
        backLabel={t("po.title")}
        isPending={query.isPending}
        isError={query.isError}
        onRetry={() => query.refetch()}
        code={po?.number}
        title={po?.supplier ?? ""}
        status={po && <PoChip status={po.status} />}
        badges={po && <>{po.revision_no > 0 && <StatusChip status="rev" tone="accent" label={t("po.rev", { n: po.revision_no })} />}{po.overdue && <OverdueChip />}</>}
        banner={po && (
          <>
            {action.error && (isConflict(action.error)
              ? <ConflictBanner onReload={() => { action.reset(); void query.refetch(); }} />
              : <Banner tone="danger">{action.error.message}</Banner>)}
            {[...po.warnings, ...sendWarnings].map((w) => <Banner key={w} tone="warning">{w}</Banner>)}
            {blocked && <Banner tone="info">{blocked}</Banner>}
            {po.reject_reason && po.status === "DRAFT" && <Banner tone="danger">{t("po.rejected", { reason: po.reject_reason })}</Banner>}
            {po.status === "CANCELLED" && <Banner tone="warning">{t("po.cancelled", { reason: po.cancel_reason })}</Banner>}
            {po.status === "SHORT_CLOSED" && <Banner tone="warning">{t("po.shortClosed", { reason: po.short_close_reason })}</Banner>}
            {po.direct_reason && <Banner tone="info">{t("po.directBecause", { reason: po.direct_reason })}</Banner>}
          </>
        )}
        actions={po && <>{buttons}{pdf}</>}
        primaryAction={po && (po.actions.length > 0 || receivable) ? <div className="flex flex-wrap gap-2">{buttons}</div> : undefined}
        meta={po ? [
          { label: t("po.total"), value: formatMoney(po.total, po.currency) },
          { label: t("po.expected"), value: formatDate(po.expected_delivery) },
          { label: t("po.buyer"), value: po.buyer },
          { label: t("po.payment"), value: po.payment_terms || "—" },
          { label: t("po.delivery"), value: po.delivery_terms || "—" },
          { label: t("po.location"), value: po.delivery_location || "—" },
          ...(po.currency !== "AED" ? [{ label: t("po.currency"), value: t("po.rate", { code: po.currency, rate: po.fx_rate_to_aed }) }] : []),
          ...(po.approved_by ? [{ label: t("po.approvedBy"), value: `${po.approved_by} · ${formatDate(po.approved_at)}` }] : []),
          ...(po.notes ? [{ label: t("po.notes"), value: po.notes }] : []),
        ] : []}
        tabs={po ? [
          { value: "lines", label: t("po.tab.lines"), count: po.lines.length, content: <Lines po={po} /> },
          { value: "revisions", label: t("po.tab.revisions"), content: <Revisions number={po.number} version={po.version} /> },
          { value: "documents", label: t("po.tab.documents"), content: <DocumentsTab ownerType="PO" ownerId={po.number} canUpload={allowed("purchase_order.create")} /> },
          { value: "activity", label: t("po.tab.activity"), content: <AuditTrail entries={[...po.events].reverse()} /> },
        ] : []}
        printView={po && <Printout po={po} />}
      />
      {po && <>
        <ConfirmDialog open={dialog === "approve"} onOpenChange={(o) => !o && setDialog(null)} title={t("po.approve")} description={t("po.approveBody")} confirmLabel={t("po.approve")}
          onConfirm={() => run(() => poApi.act(po.number, "approve", po.version))} />
        <ConfirmDialog open={dialog === "send"} onOpenChange={(o) => !o && setDialog(null)} title={t("po.send")} description={t("po.sendBody")} confirmLabel={t("po.send")}
          onConfirm={() => run(() => poApi.act(po.number, "send", po.version))} />
        {reasonDialog("reject", t("po.rejectTitle"), "reject")}
        {reasonDialog("cancel", t("po.cancelTitle"), "cancel")}
        {reasonDialog("short_close", t("po.shortTitle"), "short-close")}
      </>}
    </>
  );
}
