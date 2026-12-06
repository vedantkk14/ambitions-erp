import { ArrowDownToLine, ClipboardList, ExternalLink, PackageCheck, PackageX } from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { Button } from "../../../components/ui/button";
import { Modal } from "../../../components/ui/dialog";
import { DataState } from "../../../components/ui/async-state";
import { cn } from "../../../lib/utils";
import { downloadRowsCsv } from "../../../lib/export";
import { formatMoney } from "../../procurement/lib/format";
import { useIsMobile } from "../../procurement/hooks/use-media";
import { useWorkOrder } from "../hooks";
import { famLabel, ProgressBar, reasonLabel, RiskChip, SoonButton, Widget, WoStatusChip } from "../components";
import { fmtDateTime, fmtDue, fmtNum, fmtPct, fmtQty, fmtTime, progress } from "../lib/production";
import { t, type I18nKey } from "../i18n";
import type { WorkOrder } from "../types";

export const WO_TABS = ["inprogress", "atrisk", "onhold", "due"] as const;
export type WoTab = (typeof WO_TABS)[number];

function Material({ ready }: { ready: boolean }) {
  const label = t(ready ? "prd.wo.matReady" : "prd.wo.matNotReady");
  return ready
    ? <PackageCheck size={16} className="text-positive" aria-label={label}><title>{label}</title></PackageCheck>
    : <PackageX size={16} className="text-[#b4441f]" aria-label={label}><title>{label}</title></PackageX>;
}
const overrun = (w: WorkOrder) => { const p = progress(w.producedQty, w.plannedQty); return p !== null && p > 1 ? t("prd.wo.overrun", { pct: fmtPct(p - 1, 0) }) : null; };

export function WorkOrders({ data, isPending, isError, onRetry, tab, onTab, onOpen, now, showValue, targeted }: {
  data?: { results: WorkOrder[]; counts: Record<string, number> };
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
  tab: WoTab;
  onTab: (t: WoTab) => void;
  onOpen: (id: string) => void;
  now: number;
  showValue: boolean;
  targeted?: boolean;
}) {
  const rows = data?.results ?? [];
  const exportCsv = () => downloadRowsCsv(
    `work-orders-${tab}`,
    ["WO", "Product", "Customer", "SO", "Line", "Planned", "Produced", "Unit", "Planned kg", "Produced kg", "Start", "Due", "Status", "Risk", "Material ready", ...(showValue ? ["Value (AED)"] : [])],
    rows.map((w) => [w.no, w.product, w.customer, w.soRef, w.lineName, String(w.plannedQty), String(w.producedQty), w.unit, String(w.plannedKg), String(w.producedKg), w.start, w.due, t(`prd.wo.status.${w.status}` as I18nKey), w.risk ? t(`prd.risk.${w.risk}` as I18nKey) : "", w.materialReady ? "Yes" : "No", ...(showValue ? [((w.valueFils ?? 0) / 100).toFixed(2)] : [])]),
  );
  return (
    <Widget
      id="prd-wos" icon={ClipboardList} title={t("prd.wo.title")} sub={t("prd.wo.live")} bodyClass="prd-flush"
      className={cn("proc-list-card", targeted && "is-targeted")} isPending={isPending && !data} isError={isError && !data} onRetry={onRetry}
      actions={
        <>
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={!rows.length}><ArrowDownToLine size={13} /><span className="max-sm:sr-only">{t("prd.exportCsv")}</span></Button>
          <SoonButton icon={ExternalLink}>{t("prd.wo.open")}</SoonButton>
        </>
      }
    >
      <div className="proc-tabs" role="tablist" aria-label={t("prd.wo.title")}>
        {WO_TABS.map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={cn("proc-tab", tab === k && "is-active")} onClick={() => onTab(k)}>
            {t(`prd.wo.tab.${k}` as I18nKey)}<span className="count-chip">{data?.counts[k] ?? "–"}</span>
          </button>
        ))}
      </div>
      {rows.length === 0 ? <DataState title={t("prd.wo.empty")} /> : (
        <>
          <div className="desktop-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t("prd.wo.col.wo")} · {t("prd.wo.col.line")}</th>
                  <th scope="col">{t("prd.wo.col.product")}</th>
                  <th scope="col">{t("prd.wo.col.progress")}</th>
                  <th scope="col">{t("prd.wo.col.due")}</th>
                  <th scope="col">{t("prd.wo.col.status")} · {t("prd.wo.col.risk")}</th>
                  <th scope="col" className="text-center">{t("prd.wo.col.material")}</th>
                  {showValue && <th scope="col" className="text-end">{t("prd.wo.col.value")}</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((w) => (
                  <tr key={w.id} className="prd-row" onClick={() => onOpen(w.id)}>
                    <td>
                      <button type="button" className="order-link block" onClick={(e) => { e.stopPropagation(); onOpen(w.id); }}>{w.no}</button>
                      <span className="block text-[10px] text-muted-foreground">{w.lineName}</span>
                    </td>
                    <td>
                      <span className="block max-w-40 truncate font-medium" title={w.product}>{w.product}</span>
                      <span className="block max-w-40 truncate text-[10px] text-muted-foreground">{w.customer} · {w.soRef}</span>
                    </td>
                    <td className="min-w-36">
                      <ProgressBar produced={w.producedQty} planned={w.plannedQty} label={`${w.no} progress`} />
                      <span className="text-[10px] text-muted-foreground">{fmtQty(w.producedQty, w.unit)} / {fmtQty(w.plannedQty, w.unit)}{overrun(w) && <b className="ms-1 font-medium text-positive">{overrun(w)}</b>}</span>
                    </td>
                    <td className={cn("tabular-nums", new Date(w.due).getTime() < now && w.status !== "completed" && "font-medium text-[#b4441f]")}>{fmtDue(w.due)}</td>
                    <td><span className="flex flex-col items-start gap-1"><WoStatusChip status={w.status} /><RiskChip risk={w.risk} /></span></td>
                    <td className="text-center"><span className="inline-flex"><Material ready={w.materialReady} /></span></td>
                    {showValue && <td className="text-end tabular-nums">{w.valueFils == null ? "—" : formatMoney(w.valueFils)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="mobile-orders prd-wo-cards">
            {rows.map((w) => (
              <li key={w.id}>
                <button type="button" className="mobile-order prd-wo-card" onClick={() => onOpen(w.id)}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="order-link">{w.no}</span>
                    <span className="flex items-center gap-1.5"><RiskChip risk={w.risk} /><Material ready={w.materialReady} /></span>
                  </span>
                  <span className="mt-1.5 block truncate text-[13px] font-medium">{w.product}</span>
                  <span className="block text-[11px] text-muted-foreground">{w.lineName} · {t("prd.wo.col.due")} {fmtDue(w.due)}</span>
                  <span className="mt-2 block"><ProgressBar produced={w.producedQty} planned={w.plannedQty} /></span>
                  <span className="block text-[11px] text-muted-foreground">{fmtQty(w.producedQty, w.unit)} / {fmtQty(w.plannedQty, w.unit)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Widget>
  );
}

export function WoSheet({ id, onClose, showValue }: { id: string | null; onClose: () => void; showValue: boolean }) {
  const mobile = useIsMobile();
  const q = useWorkOrder(id);
  const w = q.data;
  return (
    <Modal open={!!id} onOpenChange={(o) => !o && onClose()} title={w?.no ?? ""} description={w ? `${w.product} · ${w.customer}` : undefined} side sheet={mobile}>
      {q.isError ? <DataState error onRetry={() => q.refetch()} /> : !w ? <div className="skeleton h-48" /> : (
        <div className="prd-sheet">
          <div className="flex flex-wrap items-center gap-2"><WoStatusChip status={w.status} /><RiskChip risk={w.risk} /></div>
          <div>
            <ProgressBar produced={w.producedQty} planned={w.plannedQty} label={`${w.no} progress`} />
            <p className="mt-1 text-sm">{fmtQty(w.producedQty, w.unit)} <span className="text-muted-foreground">/ {fmtQty(w.plannedQty, w.unit)}</span>{overrun(w) && <b className="ms-2 font-medium text-positive">{overrun(w)}</b>}</p>
          </div>
          <dl className="proc-meta is-plain prd-meta">
            <div><dt>{t("prd.wo.col.line")}</dt><dd>{w.lineName} · {famLabel(w.family)}</dd></div>
            <div><dt>{t("prd.wo.col.customer")}</dt><dd>{w.customer} · {w.soRef}</dd></div>
            <div><dt>{t("prd.wo.start")}</dt><dd>{fmtDateTime(w.start)}</dd></div>
            <div><dt>{t("prd.wo.col.due")}</dt><dd>{fmtDateTime(w.due)}</dd></div>
            {w.status === "in_progress" && <div><dt>{t("prd.wo.eta")}</dt><dd>{w.etaAt ? fmtDateTime(w.etaAt) : t("prd.wo.noEta")}</dd></div>}
            {w.status === "in_progress" && <div><dt>{t("prd.wo.rate")}</dt><dd>{w.rateKgPerHour ? `${fmtNum(w.rateKgPerHour)} kg/h` : "—"}</dd></div>}
            <div><dt>{t("prd.wo.planned")}</dt><dd>{fmtNum(w.plannedKg)} kg</dd></div>
            <div><dt>{t("prd.wo.produced")}</dt><dd>{fmtNum(w.producedKg)} kg</dd></div>
            <div><dt>{t("prd.wo.rejected")}</dt><dd>{fmtNum(w.rejectKg)} kg</dd></div>
            <div><dt>{t("prd.wo.col.material")}</dt><dd className="inline-flex items-center gap-1.5"><Material ready={w.materialReady} />{t(w.materialReady ? "prd.wo.matReady" : "prd.wo.matNotReady")}</dd></div>
            {showValue && w.valueFils != null && <div><dt>{t("prd.wo.col.value")}</dt><dd>{formatMoney(w.valueFils)}</dd></div>}
            {showValue && w.scrapCostFils != null && <div><dt>{t("prd.wo.scrapCost")}</dt><dd>{formatMoney(w.scrapCostFils)}</dd></div>}
          </dl>
          <section>
            <h3 className="prd-h3">{t("prd.wo.hourly")}</h3>
            {w.hourly.length === 0 ? <p className="text-sm text-muted-foreground">—</p> : (
              <div className="prd-mini-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={w.hourly} margin={{ left: 0, right: 0, top: 8, bottom: 0 }}>
                    <XAxis dataKey="start" tickFormatter={(v: string) => fmtTime(v)} axisLine={false} tickLine={false} tick={{ fill: "var(--chart-label)", fontSize: 9 }} minTickGap={16} />
                    <Tooltip cursor={{ fill: "hsl(var(--muted) / .6)" }} content={({ active, payload }) => active && payload?.length ? (
                      <div className="chart-tooltip"><p className="font-medium">{fmtTime((payload[0].payload as { start: string }).start)}</p><p>{fmtQty((payload[0].payload as { qty: number }).qty, w.unit)}{w.unit !== "kg" && ` · ${fmtNum((payload[0].payload as { kg: number }).kg)} kg`}</p></div>
                    ) : null} />
                    <Bar dataKey="kg" fill="#0080b8" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>
          <section>
            <h3 className="prd-h3">{t("prd.wo.rejections")}</h3>
            {w.rejections.length === 0 ? <p className="text-sm text-muted-foreground">{t("prd.wo.noRejections")}</p> : (
              <table className="prd-mini-table">
                <tbody>
                  {w.rejections.map((r) => <tr key={r.reason}><th scope="row">{reasonLabel(r.reason)}</th><td>{fmtQty(r.qty, w.unit)}{w.unit !== "kg" && <span className="text-muted-foreground"> · {fmtNum(r.kg)} kg</span>}</td></tr>)}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
