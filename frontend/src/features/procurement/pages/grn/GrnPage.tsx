import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { isConflict } from "../../api/http";
import { ConfirmDialog } from "../../components/Dialogs";
import { ConflictBanner, DocDetail } from "../../components/DocDetail";
import { Banner, Field } from "../../components/Field";
import { formatDate, formatMoney, formatQty } from "../../lib/format";
import { procurementPath } from "../../routes";
import { usePrMutation } from "../requisitions/shared";
import { mrHref } from "../../../inventory/components";
import { grnApi, type Grn } from "./api";
import { GrnChip, grnKey } from "./GrnList";
import { t } from "./i18n";
import "../../../inventory/inventory.css";

const SLUG = { PR: "requisitions", RFQ: "rfqs", PO: "purchase-orders", RCV: "receiving", QI: "inspection", GRN: "grn" } as const;

/** Material request → requisition → RFQ → order → receipt → inspection → this note. */
function Chain({ grn }: { grn: Grn }) {
  return (
    <div className="mt-4">
      <p className="mb-1 text-[11px] text-muted-foreground">{t("grn.chain")}</p>
      <p className="flex flex-wrap items-center gap-2 text-[13px]">
        {grn.chain.map((s, i) => (
          <Fragment key={s.number}>
            {i > 0 && (grn.chain[i - 1].kind === s.kind ? <span>,</span> : <ArrowRight size={13} aria-hidden="true" className="rtl:rotate-180" />)}
            {s.kind === "GRN"
              ? <b className="font-medium">{s.number}</b>
              : <a className="order-link" href={s.kind === "MR" ? mrHref(s.number) : `#${procurementPath(SLUG[s.kind], s.number)}`}>{s.number}</a>}
          </Fragment>
        ))}
      </p>
    </div>
  );
}

function Preview({ grn }: { grn: Grn }) {
  return (
    <section className="mb-4 rounded-2xl border p-4" aria-label={t("grn.preview")}>
      <h3 className="mb-2 text-[13px] font-semibold">{t("grn.preview")}</h3>
      <ul className="space-y-3">
        {grn.preview.map((p) => (
          <li key={p.line} className="text-[13px]">
            <p className="text-[11px] text-muted-foreground">{p.sku}</p>
            <p className="font-medium">{t("grn.stockIn", { qty: formatQty(p.qty, p.uom), store: grn.location_name })}</p>
            <p>{t("grn.avg", { cost: formatMoney(p.new_avg_cost), old: formatMoney(p.avg_cost), uom: p.uom })}</p>
            <p>{t("grn.poBalance", { qty: formatQty(p.po_balance, p.uom) })}</p>
            {p.locks.map((l) => (
              <p key={l.mr}>{t("grn.willLock", { qty: formatQty(l.qty, p.uom), mr: l.mr })}{l.short > 0 && ` · ${t("grn.stillShort", { qty: formatQty(l.short, p.uom) })}`}</p>
            ))}
            <p>{t("grn.free", { qty: formatQty(p.free, p.uom) })}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Locks({ grn }: { grn: Grn }) {
  return (
    <Banner tone="success">
      <p className="font-medium">{t("grn.posted")}</p>
      {grn.locks.length === 0 && <p className="text-[12px]">{t("grn.noLocks")}</p>}
      {grn.locks.map((l) => (
        <p key={l.reservation} className="text-[12px]">
          {t("grn.locked", { qty: formatQty(l.qty, l.uom), mr: l.mr })} · {l.reservation}
          {l.mr_status && ` · ${t(`grn.mr.${l.mr_status as "MATERIAL_READY"}`)}`}
        </p>
      ))}
    </Banner>
  );
}

export function GrnPage({ id }: { id: string }) {
  const query = useQuery({ queryKey: [...grnKey, "detail", id], queryFn: () => grnApi.get(id) });
  const grn = query.data;
  const [confirming, setConfirming] = useState(false);
  const action = usePrMutation((fn: () => Promise<unknown>) => fn());
  const post = grn?.actions.includes("post") && (
    <Button size="sm" disabled={action.isPending} onClick={() => setConfirming(true)}><Check size={13} />{t("grn.post")}</Button>
  );

  const lines = grn && (
    <>
      {grn.status === "DRAFT" && <Preview grn={grn} />}
      {grn.status === "DRAFT" && grn.actions.includes("post") && grn.locations.length > 1 && (
        <Field label={t("grn.store")} className="mb-4 max-w-sm">
          <select className="proc-input" value={grn.location} disabled={action.isPending}
            onChange={(e) => { const code = e.target.value; action.mutate(() => grnApi.setLocation(grn.number, grn.version, code)); }}>
            {grn.locations.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
        </Field>
      )}
      <ul className="proc-line-cards">
        {grn.lines.map((l) => (
          <li key={l.id} className="!block text-[12px]">
            <div className="flex flex-wrap justify-between gap-2">
              <b className="font-medium">{l.sku} — {l.name}</b>
              <span className="text-base font-semibold tabular-nums">{formatQty(l.qty, l.uom)}</span>
            </div>
            <p className="text-muted-foreground">{[l.batch && `${t("grn.batch")} ${l.batch}`, `${t("grn.unitCost")} ${formatMoney(l.unit_cost)} / ${l.uom}`].filter(Boolean).join(" · ")}</p>
          </li>
        ))}
      </ul>
      {grn.returns.length > 0 && (
        <p className="mt-3 flex flex-wrap gap-2 text-[12px]">
          {t("grn.returns")}:
          {grn.returns.map((r) => <a key={r.number} className="order-link" href={`#${procurementPath("grn", "returns", r.number)}`}>{r.number}</a>)}
        </p>
      )}
      <Chain grn={grn} />
    </>
  );

  return (
    <>
      <DocDetail
        backHref={`#${procurementPath("grn")}`}
        backLabel={t("grn.title")}
        isPending={query.isPending}
        isError={query.isError}
        onRetry={() => query.refetch()}
        code={grn?.number}
        title={grn?.supplier ?? ""}
        status={grn && <GrnChip tab={grn.tab} />}
        banner={grn && (
          <>
            {action.error && (isConflict(action.error)
              ? <ConflictBanner onReload={() => { action.reset(); void query.refetch(); }} />
              : <Banner tone="danger">{action.error.message}</Banner>)}
            {grn.status === "POSTED" && <Locks grn={grn} />}
          </>
        )}
        actions={post}
        primaryAction={post || undefined}
        meta={grn ? [
          { label: t("grn.po"), value: grn.po_number },
          { label: t("grn.inspection"), value: grn.inspection_number },
          { label: t("grn.store"), value: grn.location_name },
          { label: t("grn.invoice"), value: t(`grn.invoice.${grn.invoice_match_status}`) },
          ...(grn.status === "POSTED" ? [{ label: t("grn.by"), value: `${grn.posted_by} · ${formatDate(grn.posted_at)}` }] : []),
        ] : []}
        tabs={grn ? [{ value: "lines", label: t("grn.tab.lines"), count: grn.lines.length, content: lines }] : []}
      />
      {grn && (
        <ConfirmDialog open={confirming} onOpenChange={setConfirming} title={t("grn.post")} description={t("grn.postBody", { store: grn.location_name })} confirmLabel={t("grn.post")}
          onConfirm={() => { setConfirming(false); action.mutate(() => grnApi.post(grn.number, grn.version)); }} />
      )}
    </>
  );
}
