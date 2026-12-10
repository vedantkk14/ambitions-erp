import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AlertTriangle, CircleHelp, Download, MonitorPlay, Printer, TrendingDown, TrendingUp, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { ProgressBar, StatusBadge, type BadgeTone } from "../../components/sales/ui";
import { Tip } from "../../components/ui/tooltip";
import { useProductionPermissions } from "./useProductionPermissions";
import { dashboardApi } from "./api/dashboard";
import { workOrderApi } from "./api/workOrders";
import { engineeringApi, useMockProduction } from "./api/engineering";
import { go, replaceQuery, useHashRoute } from "../../lib/route";
import type { DashboardAtRiskWorkOrder, DashboardResponse } from "./types";
import "./production.css";

/* ---------- Asia/Dubai date helpers ---------- */
const TZ = "Asia/Dubai";
const isoFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
function isoDate(d: Date) {
  const parts = Object.fromEntries(isoFmt.formatToParts(d).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDate(d);
}
function dubaiHour(d: Date) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }).format(d));
}
function todayIso() {
  return isoDate(new Date());
}

/** Measures the app's own sticky header so our bar sits right under it, with no gap it could peek through. */
function useStickyTop() {
  const [top, setTop] = useState(110);
  useEffect(() => {
    const measure = () => {
      const header = document.querySelector(".top-nav");
      if (header) setTop(Math.round(header.getBoundingClientRect().bottom) + 8);
    };
    measure();
    window.addEventListener("resize", measure);
    const id = window.setInterval(measure, 1000);
    return () => { window.removeEventListener("resize", measure); window.clearInterval(id); };
  }, []);
  return top;
}

/* ---------- Formatting ---------- */
const num = (s: string | number, decimals = 0) => Number(s).toLocaleString("en-AE", { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
const pctStr = (s: string | number, decimals = 1) => `${Number(s).toLocaleString("en-AE", { maximumFractionDigits: decimals, minimumFractionDigits: decimals })}%`;
function fmtDuration(minutes: number) {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem} min`;
  return rem === 0 ? `${h} h` : `${h} h ${rem} min`;
}
function fmtDate(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-AE", { day: "2-digit", month: "short", timeZone: TZ });
}
function csvDownload(filename: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/* ---------- Filters ---------- */
type RangeKey = "today" | "yesterday" | "week" | "custom";
const RANGE_TABS: { value: RangeKey; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "This week" },
  { value: "custom", label: "Custom" },
];

function useFilters() {
  const { query } = useHashRoute();
  const range = (RANGE_TABS.some((r) => r.value === query.get("range")) ? query.get("range") : "today") as RangeKey;
  const shift = query.get("shift") ?? "";
  const workCentre = query.get("wc") ?? "";
  const customFrom = query.get("from") ?? todayIso();
  const customTo = query.get("to") ?? todayIso();

  let dateFrom: string;
  let dateTo: string;
  if (range === "today") { dateFrom = todayIso(); dateTo = todayIso(); }
  else if (range === "yesterday") { dateFrom = addDays(todayIso(), -1); dateTo = addDays(todayIso(), -1); }
  else if (range === "week") { dateFrom = addDays(todayIso(), -6); dateTo = todayIso(); }
  else { dateFrom = customFrom <= customTo ? customFrom : customTo; dateTo = customFrom <= customTo ? customTo : customFrom; }

  const singleDay = dateFrom === dateTo;
  const prevFrom = singleDay ? addDays(dateFrom, -1) : dateFrom;
  const prevTo = singleDay ? addDays(dateFrom, -1) : dateTo;
  const prevLabel = range === "today" ? "yesterday" : range === "yesterday" ? "the day before" : "the previous period";

  return { range, shift, workCentre, customFrom, customTo, dateFrom, dateTo, singleDay, prevFrom, prevTo, prevLabel };
}

/* ---------- Attention list ---------- */
interface AttentionItem {
  id: string;
  severity: "high" | "medium";
  text: string;
  since: string;
  actionLabel: string;
  action: () => void;
}
function buildAttention(data: DashboardResponse | undefined): AttentionItem[] {
  if (!data) return [];
  const now = Date.now();
  const items: AttentionItem[] = [];
  for (const m of data.machines) {
    if (m.status === "BREAKDOWN" && m.status_since) {
      const mins = (now - new Date(m.status_since).getTime()) / 60000;
      if (mins > 30) {
        items.push({
          id: `machine-${m.machine_id}`,
          severity: "high",
          text: `${m.name} has been in breakdown for ${fmtDuration(mins)}${m.status_reason ? ` (${m.status_reason})` : ""}.`,
          since: m.status_since,
          actionLabel: "Open machine",
          action: () => go("production/machines"),
        });
      }
    }
  }
  for (const wo of data.at_risk_work_orders) {
    const late = wo.reasons.some((r) => r.includes("required date"));
    const shortage = wo.reasons.some((r) => r.includes("material is short"));
    if (shortage) {
      items.push({
        id: `mat-${wo.work_order_id}`,
        severity: "high",
        text: `${wo.number} (${wo.item_name}) is short on material.`,
        since: wo.required_by,
        actionLabel: "Open material request",
        action: () => go(`production/material-requests?work_order=${wo.work_order_id}`),
      });
    } else if (late) {
      items.push({
        id: `late-${wo.work_order_id}`,
        severity: "high",
        text: `${wo.number} is planned to finish after its required date (${fmtDate(wo.required_by)}).`,
        since: wo.required_by,
        actionLabel: "Open work order",
        action: () => go(`production/work-orders/${wo.work_order_id}`),
      });
    } else if (wo.status === "ON_HOLD") {
      items.push({
        id: `hold-${wo.work_order_id}`,
        severity: "medium",
        text: `${wo.number} (${wo.item_name}) is on hold.`,
        since: wo.required_by,
        actionLabel: "Open work order",
        action: () => go(`production/work-orders/${wo.work_order_id}`),
      });
    } else if (wo.reasons.length) {
      items.push({
        id: `risk-${wo.work_order_id}`,
        severity: "medium",
        text: `${wo.number}: ${wo.reasons[0]}.`,
        since: wo.required_by,
        actionLabel: "Open work order",
        action: () => go(`production/work-orders/${wo.work_order_id}`),
      });
    }
  }
  const rank = { high: 0, medium: 1 } as const;
  items.sort((a, b) => rank[a.severity] - rank[b.severity] || a.since.localeCompare(b.since));
  return items.slice(0, 6);
}

/* ---------- Output chart buckets (fills zero gaps; never shows empty future) ---------- */
function buildChartBuckets(data: DashboardResponse | undefined, f: ReturnType<typeof useFilters>) {
  if (!data) return { labels: [] as string[], good: [] as number[], max: 0 };
  const byKey = new Map(data.output_series.map((b) => [b.bucket_start, b]));
  const labels: string[] = [];
  const good: number[] = [];
  if (data.granularity === "hour") {
    const nowHour = f.dateFrom === todayIso() ? dubaiHour(new Date()) : 23;
    for (let h = 0; h <= nowHour; h++) {
      const match = [...byKey.entries()].find(([k]) => dubaiHour(new Date(k)) === h);
      labels.push(`${String(h).padStart(2, "0")}:00`);
      good.push(match ? Number(match[1].good_base) : 0);
    }
  } else {
    let d = f.dateFrom;
    const today = todayIso();
    while (d <= f.dateTo && d <= today) {
      const match = [...byKey.entries()].find(([k]) => k.slice(0, 10) === d);
      labels.push(fmtDate(d));
      good.push(match ? Number(match[1].good_base) : 0);
      d = addDays(d, 1);
    }
  }
  return { labels, good, max: Math.max(1, ...good) };
}

/* ---------- Top-5 + Other ---------- */
function topFive(rows: { reason: string; value: number }[]) {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  const top = sorted.slice(0, 5);
  const otherValue = sorted.slice(5).reduce((s, r) => s + r.value, 0);
  const out = [...top];
  if (otherValue > 0) out.push({ reason: "Other", value: otherValue });
  return out;
}

const STATUS_TONE: Record<string, BadgeTone> = {
  DRAFT: "muted", PLANNED: "blue", RELEASED: "blue", IN_PROGRESS: "purple",
  ON_HOLD: "amber", COMPLETED: "green", CLOSED: "green", CANCELLED: "red",
};

export function ProductionDashboard() {
  const { can } = useProductionPermissions();
  const canMachines = can("production.machines");
  const f = useFilters();
  const stickyTop = useStickyTop();
  const [tv, setTv] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const refs = useQuery({
    queryKey: ["prd-dash-refs"],
    queryFn: async () => {
      const [workCentres, shifts] = await Promise.all([engineeringApi.list("work-centres"), engineeringApi.list("shifts")]);
      return { workCentres: workCentres.filter((w) => w.is_active), shifts: shifts.filter((s) => s.is_active) };
    },
  });

  const params = { date_from: f.dateFrom, date_to: f.dateTo, shift: f.shift ? Number(f.shift) : undefined, work_centre: f.workCentre ? Number(f.workCentre) : undefined };
  const dashboard = useQuery({
    queryKey: ["prd-dashboard", params],
    queryFn: () => dashboardApi.get(params),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });
  const prevParams = { date_from: f.prevFrom, date_to: f.prevTo, shift: params.shift, work_centre: params.work_centre };
  const prev = useQuery({
    queryKey: ["prd-dashboard-prev", prevParams],
    queryFn: () => dashboardApi.get(prevParams),
    enabled: f.singleDay,
    placeholderData: keepPreviousData,
  });
  const inProgress = useQuery({
    queryKey: ["prd-wo-inprogress", f.workCentre],
    queryFn: () => workOrderApi.list({ status: "IN_PROGRESS", work_centre: f.workCentre ? Number(f.workCentre) : undefined, page_size: 1 }),
  });

  const d = dashboard.data;
  const attention = useMemo(() => buildAttention(d), [d]);
  const chart = useMemo(() => buildChartBuckets(d, f), [d, f]);

  if (dashboard.isPending) {
    return (
      <div className="prd-page">
        <div className="prd-kpis"><CardSkeleton /><CardSkeleton /><CardSkeleton /><CardSkeleton /></div>
        <CardSkeleton className="min-h-64" />
      </div>
    );
  }
  if (dashboard.isError || !d) {
    return <DataState error onRetry={() => dashboard.refetch()} title="We couldn't load the production dashboard." />;
  }

  const planAttainmentPct = Number(d.planned_base) > 0 ? Math.min(100, (Number(d.good_base) / Number(d.planned_base)) * 100) : 0;
  const scrapRejectPct = Number(d.rejection_pct) + Number(d.scrap_pct);
  const scrapRejectKg = Number(d.rejected_base) + Number(d.scrap_base);
  const machinesTotal = d.machines.length;
  const running = d.machines.filter((m) => m.status === "RUNNING").length;
  const idle = d.machines.filter((m) => m.status === "IDLE" || m.status === "AVAILABLE").length;
  const breakdown = d.machines.filter((m) => m.status === "BREAKDOWN").length;
  const maintenance = d.machines.filter((m) => m.status === "MAINTENANCE").length;
  const atRiskCount = d.at_risk_work_orders.length;
  const inProgressCount = inProgress.data?.count ?? 0;

  let prevPlanPct: number | null = null;
  if (f.singleDay && prev.data && Number(prev.data.planned_base) > 0) {
    prevPlanPct = (Number(prev.data.good_base) / Number(prev.data.planned_base)) * 100;
  }
  const planDelta = prevPlanPct !== null ? planAttainmentPct - prevPlanPct : null;

  const machinesByWc = new Map<string, typeof d.machines>();
  for (const m of d.machines) {
    const list = machinesByWc.get(m.work_centre_name) ?? [];
    list.push(m);
    machinesByWc.set(m.work_centre_name, list);
  }
  const stoppedFirst = (a: { status: string }, b: { status: string }) => {
    const rank: Record<string, number> = { BREAKDOWN: 0, MAINTENANCE: 1, IDLE: 2, AVAILABLE: 2, RUNNING: 3 };
    return (rank[a.status] ?? 4) - (rank[b.status] ?? 4);
  };

  const downtimeRows = topFive(d.downtime.map((r) => ({ reason: r.reason, value: Number(r.minutes) })));
  const downtimeTotal = Number(d.downtime_total_minutes);
  const lossRows = topFive(d.losses.map((r) => ({ reason: r.reason, value: Number(r.qty_base) })));
  const lossTotal = lossRows.reduce((s, r) => s + r.value, 0);

  const planForRest = f.dateFrom === todayIso() ? Math.max(Number(d.planned_base) - Number(d.good_base), 0) : null;

  return (
    <div className="prd-page">
      {/* 1. Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h2 className="text-lg font-semibold">Production Dashboard</h2>
          <p className="text-sm text-muted-foreground">How the plant is doing right now, in plain words.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-sm tabular-nums text-muted-foreground">
            {new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(now)} GST
          </span>
          {canMachines && <Button variant="outline" onClick={() => setTv(true)}><MonitorPlay size={15} />Shop-floor TV</Button>}
          <Button variant="outline" onClick={() => window.print()}><Printer size={15} />Print report</Button>
        </div>
      </div>

      {useMockProduction && <p className="text-xs text-muted-foreground no-print">Demo workspace — connect the backend for live figures.</p>}

      {/* Filter bar */}
      <div className="prd-stickybar no-print" style={{ top: stickyTop }}>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Date range">
          {RANGE_TABS.map((r) => (
            <Button key={r.value} size="sm" variant={f.range === r.value ? "default" : "outline"} onClick={() => replaceQuery({ range: r.value })}>
              {r.label}
            </Button>
          ))}
        </div>
        {f.range === "custom" && (
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" className="q-input !w-auto" value={f.customFrom} onChange={(e) => replaceQuery({ from: e.target.value })} />
            <span className="text-sm text-muted-foreground">to</span>
            <input type="date" className="q-input !w-auto" value={f.customTo} onChange={(e) => replaceQuery({ to: e.target.value })} />
          </div>
        )}
        <select className="q-input !w-auto min-w-[9rem]" aria-label="Shift" value={f.shift} onChange={(e) => replaceQuery({ shift: e.target.value || undefined })}>
          <option value="">All shifts</option>
          {refs.data?.shifts.map((s) => <option key={s.id} value={s.id}>{s.code ?? ""} · {s.name ?? ""}</option>)}
        </select>
        <select className="q-input !w-auto min-w-[10rem]" aria-label="Work centre" value={f.workCentre} onChange={(e) => replaceQuery({ wc: e.target.value || undefined })}>
          <option value="">All work centres</option>
          {refs.data?.workCentres.map((w) => <option key={w.id} value={w.id}>{w.code ?? ""} · {w.name ?? ""}</option>)}
        </select>
        <span className="ml-auto text-xs text-muted-foreground">
          Last updated {new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(dashboard.dataUpdatedAt)}
        </span>
      </div>

      {/* 2. Headline cards */}
      <div className="prd-print prd-kpis">
        <HeadlineCard
          label="Produced vs plan" help="Good output made so far, compared with what was planned for this period."
          big={`${num(d.good_base)} kg of ${num(d.planned_base)} kg`}
          sub={`${pctStr(planAttainmentPct)} of plan so far`}
          delta={planDelta !== null ? { value: planDelta, betterUp: true, label: f.prevLabel } : null}
        >
          <ProgressBar value={planAttainmentPct} label="Produced vs plan" />
        </HeadlineCard>
        <HeadlineCard
          label="Machines running" help="Active machines running right now, out of all active machines."
          big={`${running} of ${machinesTotal}`}
          sub={[idle ? `${idle} idle` : null, breakdown ? `${breakdown} breakdown` : null, maintenance ? `${maintenance} maintenance` : null].filter(Boolean).join(" · ") || "All machines running"}
          onClick={() => document.getElementById("prd-machines")?.scrollIntoView({ behavior: "smooth", block: "start" })}
        />
        <HeadlineCard
          label="Orders at risk or late" help="Work orders that are late, likely to miss their required date, on hold, or short on material."
          big={String(atRiskCount)}
          sub={`of ${inProgressCount} in progress`}
          onClick={() => go("production/work-orders?at_risk=true")}
        />
        <HeadlineCard
          label="Scrap & rejects" help="Rejected and scrapped output as a share of everything produced this period."
          big={pctStr(scrapRejectPct)}
          sub={`${num(scrapRejectKg)} kg this period`}
        />
      </div>

      <div className="prd-body">
        <aside className="prd-aside2 no-print">
          <AttentionPanel items={attention} />
        </aside>
        <div className="prd-main">
          {/* 4. Production vs plan chart */}
          <section id="prd-output" className="dashboard-card prd-print space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">Production vs plan</h3>
              {planForRest !== null && <span className="text-sm text-muted-foreground">Plan for the rest of today: {num(planForRest)} kg</span>}
            </div>
            {chart.labels.length === 0 ? (
              <DataState title="Nothing produced in this range yet." />
            ) : (
              <OutputBarChart labels={chart.labels} values={chart.good} max={chart.max} plannedTotal={Number(d.planned_base)} />
            )}
          </section>

          {/* 5. Machines */}
          {canMachines && (
            <section id="prd-machines" className="dashboard-card space-y-3 no-print">
              <h3 className="font-medium">Machines</h3>
              {machinesTotal === 0 ? (
                <DataState title="No machines match this filter." />
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">
                    {running} running · {idle} idle · {breakdown} breakdown · {maintenance} maintenance
                  </p>
                  <div className="space-y-4">
                    {[...machinesByWc.entries()].map(([wc, list]) => (
                      <div key={wc}>
                        <p className="mb-2 text-xs font-medium uppercase text-muted-foreground">{wc}</p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {[...list].sort(stoppedFirst).map((m) => (
                            <MachineTile key={m.machine_id} m={m} now={now} />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          )}

          {/* 6. Work orders needing attention */}
          <section id="prd-wos" className="dashboard-card prd-print space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">Work orders needing attention</h3>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => exportWoCsv(d.at_risk_work_orders)}><Download size={13} />Export CSV</Button>
                <Button size="sm" variant="outline" onClick={() => go("production/work-orders")}>View all work orders</Button>
              </div>
            </div>
            {d.at_risk_work_orders.length === 0 ? (
              <DataState title="Nothing needs attention right now." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead><tr className="border-b border-border"><th className="p-2">Work order</th><th className="p-2">Product</th><th className="p-2">Progress</th><th className="p-2">Due</th><th className="p-2">Status</th></tr></thead>
                  <tbody>
                    {d.at_risk_work_orders.slice(0, 8).map((wo) => (
                      <tr key={wo.work_order_id} className="border-b border-border/60">
                        <td className="p-2"><button className="font-medium text-primary hover:underline" onClick={() => go(`production/work-orders/${wo.work_order_id}`)}>{wo.number}</button></td>
                        <td className="p-2">{wo.item_name}</td>
                        <td className="p-2">{num(wo.qty_accepted_base, wo.uom_decimals)} of {num(wo.qty_base, wo.uom_decimals)} {wo.uom_code}</td>
                        <td className="p-2">{fmtDate(wo.required_by)}</td>
                        <td className="p-2">
                          <div className="flex flex-wrap gap-1">
                            <StatusBadge label={wo.status.replace("_", " ")} tone={STATUS_TONE[wo.status] ?? "muted"} />
                            {wo.reasons.some((r) => r.includes("material is short")) && <StatusBadge label="Material short" tone="amber" />}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 7. Where we lost output */}
          <section id="prd-losses" className="dashboard-card prd-print grid grid-cols-1 gap-6 md:grid-cols-2">
            <LossList
              title={`Downtime by reason (${fmtDuration(downtimeTotal)} lost)`}
              rows={downtimeRows} total={downtimeTotal} unit="min"
              onExport={() => csvDownload("downtime-by-reason.csv", [["Reason", "Minutes"], ...downtimeRows.map((r) => [r.reason, r.value])])}
            />
            <LossList
              title={`Scrap by reason (${num(lossTotal)} kg scrapped)`}
              rows={lossRows} total={lossTotal} unit="kg"
              onExport={() => csvDownload("scrap-by-reason.csv", [["Reason", "kg"], ...lossRows.map((r) => [r.reason, r.value])])}
            />
          </section>

          {/* Efficiency (OEE) — collapsed, out of the main view */}
          <details className="dashboard-card no-print">
            <summary className="cursor-pointer font-medium">Efficiency (OEE)</summary>
            <p className="mt-2 text-sm text-muted-foreground">
              OEE = how much good output we made vs the maximum possible. Availability (machines running) × Performance (speed) × Quality (good pieces).
            </p>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <OeeStat label="Availability" value={d.availability_pct} />
              <OeeStat label="Performance" value={d.performance_pct} />
              <OeeStat label="Quality" value={d.quality_pct} />
              <OeeStat label="OEE" value={d.oee_pct} strong />
            </div>
          </details>
        </div>
      </div>

      {tv && <TvOverlay data={d} onClose={() => setTv(false)} />}
    </div>
  );
}

function exportWoCsv(rows: DashboardAtRiskWorkOrder[]) {
  csvDownload("work-orders-needing-attention.csv", [
    ["Number", "Item", "Accepted", "Qty", "UOM", "Required by", "Status", "Reasons"],
    ...rows.map((r) => [r.number, r.item_name, r.qty_accepted_base, r.qty_base, r.uom_code, r.required_by, r.status, r.reasons.join("; ")]),
  ]);
}

/* ---------- Subcomponents ---------- */
function HeadlineCard({ label, help, big, sub, delta, onClick, children }: {
  label: string; help: string; big: string; sub: string;
  delta?: { value: number; betterUp: boolean; label: string } | null;
  onClick?: () => void; children?: React.ReactNode;
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag className="dashboard-card kpi-card text-left" onClick={onClick}>
      <div className="kpi-title">
        <h2>{label}</h2>
        <Tip label={help}><span className="inline-flex cursor-help text-muted-foreground"><CircleHelp size={14} /></span></Tip>
      </div>
      <p className="kpi-value">{big}</p>
      {children}
      <p className="kpi-caption">{sub}</p>
      {delta && (
        <p className={`kpi-caption flex items-center gap-1 ${(delta.value >= 0) === delta.betterUp ? "text-positive" : "text-[#957024]"}`}>
          {delta.value >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
          {delta.value >= 0 ? "Higher" : "Lower"} than {delta.label} by {Math.abs(delta.value).toFixed(1)}%
        </p>
      )}
    </Tag>
  );
}

function AttentionPanel({ items }: { items: AttentionItem[] }) {
  return (
    <div className="dashboard-card space-y-3">
      <h3 className="font-medium">Needs attention</h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing needs attention right now.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((it) => (
            <li key={it.id} className="flex items-start gap-2 border-b border-border/60 pb-3 last:border-0 last:pb-0">
              <AlertTriangle size={15} className={it.severity === "high" ? "mt-0.5 shrink-0 text-accent" : "mt-0.5 shrink-0 text-muted-foreground"} />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm">{it.text}</p>
                <Button size="sm" variant="outline" onClick={it.action}>{it.actionLabel}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OutputBarChart({ labels, values, max, plannedTotal }: { labels: string[]; values: number[]; max: number; plannedTotal: number }) {
  const avgPace = labels.length ? plannedTotal / labels.length : 0;
  const scaleMax = Math.max(max, avgPace);
  const linePct = scaleMax > 0 ? (avgPace / scaleMax) * 100 : 0;
  return (
    <div>
      <div className="relative flex items-end gap-1" style={{ height: 160 }}>
        {avgPace > 0 && (
          <div className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-muted-foreground/60" style={{ bottom: `${linePct}%` }} />
        )}
        {values.map((v, i) => (
          <div key={i} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${labels[i]}: ${num(v)} kg`}>
            <div className="w-full rounded-t bg-primary/70" style={{ height: `${(v / scaleMax) * 100}%`, minHeight: v > 0 ? 2 : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1">
        {labels.map((l, i) => (
          <span key={i} className="min-w-0 flex-1 truncate text-center text-[10px] text-muted-foreground">{labels.length > 14 && i % 2 === 1 ? "" : l}</span>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Good output, kg · dashed line is the average pace needed to hit plan ({num(avgPace)} kg per bar)</p>
    </div>
  );
}

function MachineTile({ m, now }: { m: DashboardResponseMachine; now: number }) {
  const tone: Record<string, BadgeTone> = { RUNNING: "green", IDLE: "muted", AVAILABLE: "muted", BREAKDOWN: "red", MAINTENANCE: "amber" };
  const since = m.status_since ? (now - new Date(m.status_since).getTime()) / 60000 : null;
  return (
    <div className="rounded-xl border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-sm font-medium">{m.name}</p>
        <StatusBadge label={m.status} tone={tone[m.status] ?? "muted"} />
      </div>
      {m.status === "RUNNING" && m.current_job_card && (
        <p className="mt-1 truncate text-xs text-muted-foreground">{m.current_job_card}{m.current_operators.length ? ` · ${m.current_operators.join(", ")}` : ""}</p>
      )}
      {(m.status === "BREAKDOWN" || m.status === "MAINTENANCE") && since !== null && (
        <p className="mt-1 truncate text-xs text-muted-foreground">{m.status_reason ?? "No reason given"} · {fmtDuration(since)}</p>
      )}
      {(m.status === "IDLE" || m.status === "AVAILABLE") && since !== null && (
        <p className="mt-1 truncate text-xs text-muted-foreground">Idle for {fmtDuration(since)}</p>
      )}
    </div>
  );
}
type DashboardResponseMachine = DashboardResponse["machines"][number];

function LossList({ title, rows, total, unit, onExport }: { title: string; rows: { reason: string; value: number }[]; total: number; unit: string; onExport: () => void }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-medium">{title}</h4>
        <Button size="sm" variant="outline" onClick={onExport}><Download size={13} />Export CSV</Button>
      </div>
      {rows.length === 0 ? (
        <DataState title="No losses recorded in this range." />
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.reason}>
              <div className="flex justify-between text-sm"><span>{r.reason}</span><span>{num(r.value)} {unit} · {total ? pctStr((r.value / total) * 100, 0) : "0%"}</span></div>
              <div className="mt-1"><ProgressBar value={(r.value / max) * 100} label={r.reason} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OeeStat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-xl border border-border p-3 text-center">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={strong ? "text-xl font-semibold" : "text-lg font-medium"}>{pctStr(value, 0)}</p>
    </div>
  );
}

function TvOverlay({ data, onClose }: { data: DashboardResponse; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const running = data.machines.filter((m) => m.status === "RUNNING").length;
  const attention = buildAttention(data);
  return createPortal(
    <div className="prd-tv dark" role="dialog" aria-modal="true" aria-label="Shop-floor TV">
      <header className="prd-tv-head">
        <h2>Shop-floor TV</h2>
        <button type="button" className="prd-tv-btn" onClick={onClose} aria-label="Exit"><X size={22} /></button>
      </header>
      <div className="prd-tv-body space-y-8">
        <div className="prd-kpis">
          <div className="dashboard-card kpi-card"><h2>Produced vs plan</h2><p className="kpi-value">{num(data.good_base)} of {num(data.planned_base)} kg</p></div>
          <div className="dashboard-card kpi-card"><h2>Machines running</h2><p className="kpi-value">{running} of {data.machines.length}</p></div>
          <div className="dashboard-card kpi-card"><h2>Orders at risk</h2><p className="kpi-value">{data.at_risk_work_orders.length}</p></div>
        </div>
        <div>
          <h3 className="mb-3 text-2xl font-semibold">Needs attention</h3>
          {attention.length === 0 ? <p className="prd-tv-empty">Nothing needs attention right now.</p> : (
            <ul className="space-y-3">{attention.map((it) => <li key={it.id} className="rounded-2xl border border-border p-4 text-lg">{it.text}</li>)}</ul>
          )}
        </div>
        <div>
          <h3 className="mb-3 text-2xl font-semibold">Machines</h3>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
            {data.machines.map((m) => <MachineTile key={m.machine_id} m={m} now={Date.now()} />)}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
