import { useRef, useState } from "react";
import { ArrowRight, Ban, Send } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { Modal } from "../../../../components/ui/dialog";
import { isConflict } from "../../api/http";
import { ConfirmDialog } from "../../components/Dialogs";
import { AuditTrail, ConflictBanner, DocDetail } from "../../components/DocDetail";
import { DocumentsTab } from "../../components/DocumentsTab";
import { Banner } from "../../components/Field";
import { tokenStore } from "../../../../shared/auth/tokenStore";
import { daysUntil, formatDate } from "../../lib/format";
import { procurementPath } from "../../routes";
import { CreatePos } from "../po/CreatePos";
import { usePrMutation } from "../requisitions/shared";
import { mrHref } from "../../../inventory/components";
import { readFile, rfqApi, RfqError, type Entry, type Rfq } from "./api";
import { Comparison } from "./Comparison";
import { EntryChip, RfqChip, SupplierChecklist, useRfq } from "./shared";
import { t } from "./i18n";
import "../../../inventory/inventory.css";

const deadline = (date: string) => {
  const days = daysUntil(date);
  return days > 0 ? t("rfq.daysLeft", { n: days }) : days === 0 ? t("rfq.dueToday") : t("rfq.daysOver", { n: -days });
};

function SupplierCard({ rfq, entry, run, upload }: {
  rfq: Rfq; entry: Entry;
  run: (action: () => Promise<unknown>) => void;
  upload: (entry: Entry) => void;
}) {
  const quoting = rfq.actions.includes("quote");
  const chasing = rfq.actions.includes("chase") && entry.status !== "RECEIVED";
  const button = (label: string, onClick: () => void) => <Button size="sm" variant="ghost" onClick={onClick}>{label}</Button>;
  return (
    <section className="rounded-2xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">{entry.name}</p>
          <p className="text-[11px] text-muted-foreground">
            {entry.currency} · {entry.payment_terms}
            {entry.status === "SENT" && ` · ${deadline(rfq.reply_by)}`}
            {entry.reminders_sent > 0 && ` · ${t("rfq.reminders", { n: entry.reminders_sent })}`}
            {entry.valid_until && ` · ${t("rfq.validUntil", { date: formatDate(entry.valid_until) })}`}
            {entry.entered_by && ` · ${t("rfq.enteredBy", { name: entry.entered_by })}`}
          </p>
        </div>
        <EntryChip status={entry.status} />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {quoting && <Button size="sm" asChild><a href={`#${procurementPath("rfqs", rfq.number, "quote", String(entry.id))}`}>{entry.quotes.length ? t("rfq.editQuote") : t("rfq.enter")}</a></Button>}
        {quoting && <Button size="sm" variant="outline" onClick={() => upload(entry)}>{t("rfq.upload")}</Button>}
        {button(t("rfq.template"), () => run(() => rfqApi.download(rfq.number, entry.id, "template")))}
        {button(t("rfq.pdf"), () => run(() => rfqApi.download(rfq.number, entry.id, "pdf")))}
        {entry.attachment_name && button(t("rfq.attachment"), () => run(() => rfqApi.download(rfq.number, entry.id, "attachment")))}
        {chasing && button(t("rfq.remind"), () => run(() => rfqApi.chase(rfq.number, entry.id, "remind", rfq.version)))}
        {chasing && entry.status === "SENT" && button(t("rfq.noResponse"), () => run(() => rfqApi.chase(rfq.number, entry.id, "no-response", rfq.version)))}
        {chasing && entry.status === "SENT" && button(t("rfq.decline"), () => run(() => rfqApi.chase(rfq.number, entry.id, "decline", rfq.version)))}
      </div>
    </section>
  );
}

function Chain({ rfq }: { rfq: Rfq }) {
  const arrow = <ArrowRight size={13} aria-hidden="true" className="rtl:rotate-180" />;
  return (
    <ul className="inv-stockcard">
      {rfq.lines.map((l) => (
        <li key={l.id} className="flex-wrap items-center">
          <span className="flex flex-wrap items-center gap-2">
            {l.sources.map((s) => <a key={s} className="order-link" href={mrHref(s)}>{s}</a>)}
            {l.sources.length > 0 && arrow}
            <a className="order-link" href={`#${procurementPath("requisitions", l.pr_number)}`}>{l.pr_number}</a>
            {arrow}<b className="font-medium">{rfq.number}</b>
          </span>
          <span>{l.sku}</span>
        </li>
      ))}
    </ul>
  );
}

export function RfqDetail({ id }: { id: string }) {
  const query = useRfq(id);
  const rfq = query.data;
  const [dialog, setDialog] = useState<"send" | "cancel" | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const action = usePrMutation((fn: () => Promise<unknown>) => fn());
  const run = (fn: () => Promise<unknown>) => action.mutate(fn);
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<Entry | null>(null);
  const warnings = (action.data as Rfq | undefined)?.warnings ?? [];
  const rows = action.error instanceof RfqError ? action.error.rows : [];
  const canOrder = !!tokenStore.user()?.permissions.includes("purchase_order.create");

  const upload = async (file: File | undefined) => {
    const entry = target.current;
    if (!file || !entry || !rfq) return;
    const payload = await readFile(file);
    run(() => rfqApi.importExcel(rfq.number, entry.id, rfq.version, payload));
    if (input.current) input.current.value = "";
  };

  return (
    <>
      <input ref={input} type="file" accept=".xlsx" className="sr-only" aria-label={t("rfq.upload")} onChange={(e) => void upload(e.target.files?.[0])} />
      <DocDetail
        backHref={`#${procurementPath("rfqs")}`}
        backLabel={t("rfq.title")}
        isPending={query.isPending}
        isError={query.isError}
        onRetry={() => query.refetch()}
        code={rfq?.number}
        title={rfq?.title ?? ""}
        status={rfq && <RfqChip status={rfq.status} />}
        banner={rfq && (
          <>
            {action.error && (isConflict(action.error)
              ? <ConflictBanner onReload={() => { action.reset(); void query.refetch(); }} />
              : <Banner tone="danger"><p>{action.error.message}</p>{rows.map((r) => <p key={`${r.row}${r.error}`} className="text-[12px]">{t("rfq.rowError", { row: r.row, error: r.error })}</p>)}</Banner>)}
            {warnings.map((w) => <Banner key={w} tone="warning">{w}</Banner>)}
            {rfq.selected.map((g) => <Banner key={g.supplier_name} tone="success">{t("rfq.selected")}: {g.supplier_name} — {g.lines.map((l) => `${l.sku} ${l.qty} ${l.uom}`).join(", ")}</Banner>)}
          </>
        )}
        primaryAction={rfq?.status === "EVALUATED" && canOrder ? <CreatePos rfq={rfq.number} version={rfq.version} /> : undefined}
        actions={rfq && <>
          {rfq.status === "EVALUATED" && canOrder && <CreatePos rfq={rfq.number} version={rfq.version} />}
          {rfq.actions.includes("send") && <Button size="sm" variant={rfq.status === "DRAFT" ? "default" : "outline"} onClick={() => { setPicked([]); setDialog("send"); }}><Send size={13} />{t("rfq.addSuppliers")}</Button>}
          {rfq.actions.includes("cancel") && <Button size="sm" variant="ghost" onClick={() => setDialog("cancel")}><Ban size={13} />{t("rfq.cancel")}</Button>}
        </>}
        meta={rfq ? [
          { label: t("rfq.replyBy"), value: `${formatDate(rfq.reply_by)} · ${deadline(rfq.reply_by)}` },
          { label: t("rfq.replies"), value: `${rfq.replied} / ${rfq.entries.length}` },
          { label: t("rfq.deliverTo"), value: rfq.delivery_location || "—" },
          { label: t("rfq.createdBy"), value: rfq.created_by },
          ...(rfq.terms ? [{ label: t("rfq.terms"), value: rfq.terms }] : []),
        ] : []}
        tabs={rfq ? [
          { value: "suppliers", label: t("rfq.tab.suppliers"), count: rfq.entries.length, content: <div className="space-y-3">{rfq.entries.map((e) => <SupplierCard key={e.id} rfq={rfq} entry={e} run={run} upload={(x) => { target.current = x; input.current?.click(); }} />)}</div> },
          { value: "compare", label: t("rfq.tab.compare"), content: <Comparison rfq={rfq} /> },
          { value: "chain", label: t("rfq.tab.chain"), content: <div className="space-y-6"><Chain rfq={rfq} /><DocumentsTab ownerType="RFQ" ownerId={rfq.number} canUpload={!!tokenStore.user()?.permissions.includes("rfq.create")} /></div> },
          { value: "activity", label: t("rfq.tab.activity"), content: <AuditTrail entries={[...rfq.events].reverse()} /> },
        ] : []}
      />
      {rfq && <>
        <Modal open={dialog === "send"} onOpenChange={(o) => !o && setDialog(null)} title={t("rfq.addSuppliers")} sheet>
          {dialog === "send" && <SupplierChecklist itemRefs={[...new Set(rfq.lines.map((l) => l.item_ref))]} picked={picked} onChange={setPicked} exclude={rfq.entries.map((e) => e.code)} />}
          <div className="proc-dialog-actions">
            <Button disabled={!picked.length} onClick={() => { run(() => rfqApi.send(rfq.number, rfq.version, picked)); setDialog(null); }}>{t("rfq.send")}</Button>
          </div>
        </Modal>
        <ConfirmDialog open={dialog === "cancel"} onOpenChange={(o) => !o && setDialog(null)} title={t("rfq.cancel")} description={t("rfq.cancelBody")} confirmLabel={t("rfq.cancel")} danger
          onConfirm={() => { run(() => rfqApi.cancel(rfq.number, rfq.version)); setDialog(null); }} />
      </>}
    </>
  );
}
