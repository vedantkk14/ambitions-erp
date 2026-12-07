import { AlarmClock, CircleGauge, Cog, Gauge, PackageCheck, Recycle } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { KpiCard } from "../../../components/dashboard/KpiCard";
import { CardSkeleton } from "../../../components/ui/async-state";
import type { Kpi } from "../../../types";
import { attainment, delta, fmtKg, fmtNum, fmtPct, goodKg, oee, onTimePct, scrapPct } from "../lib/production";
import { t, type I18nKey } from "../i18n";
import type { KpiResponse, Metrics, ProdFilters } from "../types";

export type KpiKey = "output" | "oee" | "ontime" | "scrap" | "running" | "behind";
export const KPI_TARGET: Record<KpiKey, { widget: string; patch: Record<string, string | null> }> = {
  output: { widget: "prd-output", patch: {} },
  oee: { widget: "prd-losses", patch: { loss: "downtime" } },
  ontime: { widget: "prd-wos", patch: { wo: "due" } },
  scrap: { widget: "prd-losses", patch: { loss: "scrap" } },
  running: { widget: "prd-machines", patch: { board: "stopped" } },
  behind: { widget: "prd-wos", patch: { wo: "atrisk" } },
};

type Def = {
  key: KpiKey; icon: LucideIcon; variant: Kpi["variant"];
  value: (m: Metrics, k: KpiResponse) => number | null;
  show: (v: number | null, k: KpiResponse) => string;
  note: (k: KpiResponse) => string;
  /** Higher is better? (drives the caption colour) */
  better: "up" | "down";
  /** Percent-type values compare in percentage points. */
  pp?: boolean;
  live?: boolean;
};

const DEFS: Def[] = [
  {
    key: "output", icon: PackageCheck, variant: "dark", better: "up", pp: true,
    value: (m) => attainment(goodKg(m), m.plannedKg),
    show: (_v, k) => fmtKg(goodKg(k.current)),
    note: (k) => t("prd.kpi.ofPlan", { pct: fmtPct(attainment(goodKg(k.current), k.current.plannedKg)) }),
  },
  {
    key: "oee", icon: Gauge, variant: "blue", better: "up", pp: true,
    value: (m) => oee(m).value, show: (v) => fmtPct(v),
    note: (k) => { const o = oee(k.current); return t("prd.kpi.ape", { a: fmtPct(o.availability, 0), p: fmtPct(o.performance, 0), q: fmtPct(o.quality, 0) }); },
  },
  {
    key: "ontime", icon: AlarmClock, variant: "default", better: "up", pp: true,
    value: (m) => onTimePct(m.woOnTime, m.woCompleted), show: (v) => fmtPct(v, 0),
    note: (k) => t("prd.kpi.completed", { n: k.current.woOnTime, total: k.current.woCompleted }),
  },
  {
    key: "scrap", icon: Recycle, variant: "default", better: "down", pp: true,
    value: (m) => scrapPct(m.rejectKg, m.producedKg), show: (v) => fmtPct(v),
    note: (k) => t("prd.kpi.rejected", { kg: fmtKg(k.current.rejectKg) }),
  },
  {
    key: "running", icon: Cog, variant: "default", better: "up", live: true,
    value: (_m, k) => k.machinesRunning, show: (_v, k) => `${k.machinesRunning}/${k.machinesTotal}`,
    note: (k) => t("prd.kpi.stopped", { n: k.machinesTotal - k.machinesRunning }),
  },
  {
    key: "behind", icon: CircleGauge, variant: "default", better: "down", live: true,
    value: (_m, k) => k.behind, show: (v) => fmtNum(v),
    note: () => t("prd.kpi.behindCaption"),
  },
];

function fmtDelta(d: number, pp?: boolean) {
  const sign = d > 0 ? "+" : d < 0 ? "−" : "±";
  return pp ? `${sign}${Math.abs(d * 100).toFixed(1)} pp` : `${sign}${Math.abs(d)}`;
}

/** Six KPI cards: value, sparkline, delta vs previous period. Click → scrolls to and filters the related widget. */
export function KpiRow({ data, isPending, isError, onRetry, filters, active, onSelect, only }: {
  data?: KpiResponse;
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
  filters: ProdFilters;
  active: KpiKey | null;
  onSelect: (k: KpiKey) => void;
  only?: KpiKey[];
}) {
  const defs = only ? DEFS.filter((d) => only.includes(d.key)) : DEFS;
  if (isPending && !data) return <div className="prd-kpis">{defs.map((d) => <CardSkeleton key={d.key} />)}</div>;
  if (isError && !data)
    return (
      <div className="prd-kpis">
        <div className="dashboard-card prd-error col-span-full" role="alert">
          <p>{t("prd.error")}</p>
          <button type="button" className="underline" onClick={onRetry}>{t("prd.retry")}</button>
        </div>
      </div>
    );
  if (!data) return null;
  const closed = data.closed;
  const period = t(`prd.period.${filters.range}` as I18nKey);
  return (
    <div className="prd-kpis">
      {defs.map((d) => {
        const noData = !d.live && closed !== null;
        const cur = noData ? null : d.value(data.current, data);
        const prev = d.key === "running" ? data.machinesRunningPrev : d.key === "behind" ? data.behindPrev : d.value(data.previous, data);
        const diff = delta(cur, prev);
        const good = diff === null || diff === 0 ? null : (diff > 0) === (d.better === "up");
        const points = (d.key === "running" ? data.runningSeries : d.key === "behind" ? data.behindSeries : data.series.map((m) => d.value(m, data) ?? 0))
          .map((value) => ({ value }));
        const kpi: Kpi = {
          id: d.key, label: t(`prd.kpi.${d.key}` as I18nKey), module: "Manufacturing", description: "", variant: d.variant,
          value: noData ? "—" : d.show(cur, data),
          caption: noData ? t(closed === "no_data" ? "prd.noData" : "prd.closed.title") : diff === null ? t("prd.kpi.noCompare") : t("prd.kpi.vs", { d: fmtDelta(diff, d.pp), period: d.live ? t("prd.period.now") : period }),
          trend: good === null ? "neutral" : good ? "positive" : "warning",
          points: noData ? [] : points,
        };
        return <KpiCard key={d.key} kpi={kpi} icon={d.icon} active={active === d.key} period={noData ? undefined : d.note(data)} onClick={() => onSelect(d.key)} />;
      })}
    </div>
  );
}
