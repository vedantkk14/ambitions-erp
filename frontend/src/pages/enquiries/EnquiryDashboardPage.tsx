import { useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlarmClock, BadgeCheck, CalendarClock, FileCheck2, FolderOpen, Inbox, Plus, Table2, Trophy, Wallet, Hourglass, CircleDollarSign, TimerReset } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { KpiCards, StatusBadge } from "../../components/sales/ui";
import { useEnquiryDashboard } from "../../hooks/useEnquiries";
import { useQuotationSummary } from "../../hooks/useQuotations";
import { go } from "../../lib/route";
import { money } from "../../lib/formatters";
import { cn } from "../../lib/utils";
import type { Enquiry, EnquiryDashboard, TrendMetric, TrendRange } from "../../types/enquiry";
import { followUpText } from "./EnquiriesListPage";
import "../../components/sales/sales.css";

/** One series, so one blue (4.5:1 on white). The area under it is a 10% wash. */
const BLUE = "#2563EB";
const LIST = "crm/client-enquiries";
const METRICS: [TrendMetric, string][] = [["new", "New enquiries"], ["won", "Won"], ["lost", "Lost"]];
const RANGES: [TrendRange, string, string][] = [["30d", "Last 30 days", "Total last 30 days"], ["6m", "Last 6 months", "Total this month"]];

const label = (iso: string, range: TrendRange, long = false) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...(range === "6m" ? { month: long ? "long" : "short", year: long ? "numeric" : undefined } : { day: "numeric", month: "short" }) })
    .format(new Date(range === "6m" ? `${iso}-01T12:00:00Z` : `${iso}T12:00:00Z`));
const percent = (value: number | null) => (value === null ? "—" : `${Math.round(value)}%`);

function TrendTooltip({ active, payload, range, metric }: { active?: boolean; payload?: { payload: { iso: string; value: number } }[]; range: TrendRange; metric: string }) {
  if (!active || !payload?.length) return null;
  const { iso, value } = payload[0].payload;
  return (
    <div className="rounded-xl border border-border bg-card px-3 py-2 text-xs shadow-md">
      <p className="text-muted-foreground">{label(iso, range, true)}</p>
      <p className="mt-1 flex items-center gap-2">
        <span className="inline-block h-0.5 w-3 rounded" style={{ backgroundColor: BLUE }} aria-hidden="true" />
        <b className="text-sm font-semibold text-foreground">{value}</b>
        <span className="text-muted-foreground">{metric}</span>
      </p>
    </div>
  );
}

function TrendCard({ data, loading }: { data: EnquiryDashboard; loading: boolean }) {
  const [metric, setMetric] = useState<TrendMetric>("new");
  const [range, setRange] = useState<TrendRange>("30d");
  const [table, setTable] = useState(false);
  const trend = data.trends[range];
  const points = trend.labels.map((iso, i) => ({ iso, name: label(iso, range), value: trend[metric][i] }));
  const total = range === "30d" ? points.reduce((sum, p) => sum + p.value, 0) : (points.at(-1)?.value ?? 0);
  const metricName = METRICS.find(([k]) => k === metric)![1];
  const summary = `${metricName}: ${total} ${RANGES.find(([k]) => k === range)![2].toLowerCase().replace("total ", "")}`;
  const last = points.length - 1;

  return (
    <section className={cn("dashboard-card", loading && "opacity-70 transition-opacity")} aria-labelledby="trend-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-3">
          <h2 id="trend-title" className="text-sm font-semibold">Client enquiry trend</h2>
          <div className="flex flex-wrap gap-2">
            <div className="q-tabs w-fit" role="tablist" aria-label="Measure">
              {METRICS.map(([key, name]) => <button key={key} type="button" role="tab" aria-selected={metric === key} onClick={() => setMetric(key)}>{name}</button>)}
            </div>
            <div className="q-tabs w-fit" role="tablist" aria-label="Period">
              {RANGES.map(([key, name]) => <button key={key} type="button" role="tab" aria-selected={range === key} onClick={() => setRange(key)}>{name}</button>)}
            </div>
          </div>
        </div>
        <div className="text-right">
          <p className="text-3xl font-semibold leading-none tracking-tight">{total}</p>
          <p className="mt-1.5 text-xs text-muted-foreground">{RANGES.find(([k]) => k === range)![2]}</p>
        </div>
      </div>

      {table ? (
        <div className="mt-5 max-h-72 overflow-y-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-2 font-medium">{range === "6m" ? "Month" : "Date"}</th><th className="py-2 text-right font-medium">{metricName}</th></tr></thead>
            <tbody>{points.map((p) => <tr key={p.iso} className="border-t border-border"><td className="py-2">{label(p.iso, range, true)}</td><td className="py-2 text-right tabular-nums">{p.value}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="mt-5 h-64" role="img" aria-label={`${summary}. Use “View as table” for every value.`}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 12, right: 14, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="name" tickLine={false} axisLine={false} tickMargin={10} minTickGap={24} tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={34} domain={[0, (max: number) => Math.max(4, Math.ceil(max * 1.2))]} tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }} />
              <Tooltip content={<TrendTooltip range={range} metric={metricName} />} cursor={{ stroke: "hsl(var(--muted-foreground))", strokeWidth: 1 }} />
              <Area
                type="monotone" dataKey="value" stroke={BLUE} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
                fill={BLUE} fillOpacity={0.1} isAnimationActive={false}
                dot={(p: { cx: number; cy: number; index: number }) =>
                  p.index === last ? <circle key="end" cx={p.cx} cy={p.cy} r={4} fill={BLUE} stroke="#fff" strokeWidth={2} /> : <g key={p.index} />}
                activeDot={{ r: 5, fill: BLUE, stroke: "#fff", strokeWidth: 2 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
      <div className="mt-3 flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => setTable((v) => !v)}><Table2 size={14} /> {table ? "View as chart" : "View as table"}</Button>
      </div>
    </section>
  );
}

function BarRow({ name, count, max, color }: { name: string; count: number; max: number; color: string }) {
  return (
    <li className="grid grid-cols-[minmax(0,9rem)_1fr_2rem] items-center gap-3 text-sm">
      <span className="truncate" title={name}>{name}</span>
      <span className="h-3.5">
        <span className="block h-full rounded-r-[4px]" style={{ width: count ? `max(${(count / max) * 100}%, 4px)` : 0, backgroundColor: color }} />
      </span>
      <span className="text-right font-medium tabular-nums">{count}</span>
    </li>
  );
}

function Breakdown({ title, note, rows, empty }: { title: string; note: string; rows: { key: number; name: string; count: number; color: string }[]; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section className="dashboard-card" aria-label={title}>
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="mb-4 text-xs text-muted-foreground">{note}</p>
      {rows.some((r) => r.count) ? <ul className="space-y-2.5">{rows.map((r) => <BarRow key={r.key} name={r.name} count={r.count} max={max} color={r.color} />)}</ul> : <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>}
    </section>
  );
}

function FollowUpBadge({ e }: { e: Enquiry }) {
  if (e.overdue) return <StatusBadge label={e.overdueDays ? `${e.overdueDays}d overdue` : "Overdue"} tone="red" />;
  return <span className="text-xs text-muted-foreground">{e.followUpAt ? followUpText(e.followUpAt) : ""}</span>;
}

export function EnquiryDashboardPage() {
  const dash = useEnquiryDashboard();
  const quotes = useQuotationSummary();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="max-w-2xl text-sm text-muted-foreground">A quick read on new client enquiries, follow-ups and quotations. Click a card to see the enquiries behind it.</p>
        <div className="flex gap-2">
          <Button variant="outline" className="h-11" onClick={() => go(LIST)}>All enquiries</Button>
          <Button className="h-11" onClick={() => go(`${LIST}/new`)}><Plus size={16} /> New client enquiry</Button>
        </div>
      </div>

      <section className="space-y-3" aria-label="Enquiries">
        <h2 className="text-sm font-semibold">Enquiries</h2>
        <KpiCards
          query={dash}
          render={({ kpis: k, trends }) => [
            { label: "New this month", value: String(k.newThisMonth), caption: k.newChangePct === null ? "Nothing to compare yet" : "vs same days last month", icon: Inbox, tone: "blue", delta: k.newChangePct, spark: trends["30d"].new, onClick: () => go(LIST) },
            { label: "Open enquiries", value: String(k.open), caption: `${k.onHold} on hold`, icon: FolderOpen, tone: "violet", onClick: () => go(LIST) },
            { label: "Overdue follow-ups", value: String(k.overdue), caption: k.overdue ? "Reach out to these first" : "All caught up", warning: k.overdue > 0, tone: "red", icon: AlarmClock, onClick: () => go(`${LIST}?followup=overdue`) },
            { label: "Due today", value: String(k.dueToday), caption: `${k.noFollowUp} open with no follow-up set`, icon: CalendarClock, tone: "slate", onClick: () => go(`${LIST}?followup=today`) },
            { label: `Win rate · ${k.windowDays} days`, value: percent(k.winRate), caption: `${k.wonCount} won of ${k.decidedCount} closed`, icon: Trophy, tone: "green", spark: trends["30d"].won },
            { label: `Quoted · ${k.windowDays} days`, value: percent(k.quotedRate), caption: `${k.quotedCount} of ${k.createdRecent} enquiries got a quotation`, icon: FileCheck2, tone: "blue" },
            { label: "Pipeline value", value: money(k.pipelineValue, "AED", true), caption: "Quotations on open enquiries", icon: Wallet, tone: "violet" },
            { label: `Won value · ${k.windowDays} days`, value: money(k.wonValue, "AED", true), caption: "Quotations on won enquiries", icon: BadgeCheck, tone: "green" },
          ]}
        />
      </section>

      {dash.isPending ? <CardSkeleton className="!min-h-[380px]" /> : dash.isError || !dash.data ? (
        <div className="dashboard-card"><DataState error onRetry={() => dash.refetch()} /></div>
      ) : (
        <>
          <TrendCard data={dash.data} loading={dash.isPlaceholderData} />
          <div className="grid gap-4 lg:grid-cols-3">
            <Breakdown title="Enquiries by status" note="All enquiries, by where they are now" empty="No enquiries yet."
              rows={dash.data.byStatus.map((s) => ({ key: s.id, name: s.name, count: s.count, color: s.color }))} />
            <Breakdown title="Where enquiries come from" note={`Sources · last ${dash.data.kpis.windowDays} days`} empty="No enquiries in this period."
              rows={dash.data.bySource.map((s) => ({ key: s.id, name: s.name, count: s.count, color: BLUE }))} />
            <section className="dashboard-card" aria-label="Needs attention">
              <h2 className="text-sm font-semibold">Needs attention</h2>
              <p className="mb-3 text-xs text-muted-foreground">Overdue or due today</p>
              {dash.data.attention.length ? (
                <ul className="divide-y divide-border">
                  {dash.data.attention.map((e) => (
                    <li key={e.id}>
                      <button type="button" className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left" onClick={() => go(`${LIST}/${e.id}/edit`)}>
                        <span className="min-w-0"><span className="block truncate text-sm font-medium">{e.name}</span><span className="block text-xs text-muted-foreground">{e.number} · {e.statusName}</span></span>
                        <FollowUpBadge e={e} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="py-6 text-center text-sm text-muted-foreground">Nothing is due. Nice.</p>}
            </section>
          </div>
        </>
      )}

      <section className="space-y-3" aria-label="Quotations">
        <h2 className="text-sm font-semibold">Quotations</h2>
        <KpiCards
          query={quotes}
          render={(q) => [
            { label: "Open quotes value", value: money(q.openValue, "AED", true), caption: `${q.openCount} open quotations`, icon: CircleDollarSign, tone: "blue", onClick: () => go("crm/quotations") },
            { label: "Pending approval", value: String(q.pendingApproval), caption: "Waiting for a manager", icon: Hourglass, tone: "violet", onClick: () => go("crm/quotations?status=pending_approval") },
            { label: "Quote win rate · 90 days", value: q.winRate === null ? "—" : `${Math.round(q.winRate)}%`, caption: `${q.wonCount} won of ${q.decidedCount} decided`, icon: Trophy, tone: "green" },
            { label: "Expiring in 7 days", value: String(q.expiringSoon), caption: q.expiringSoon ? "Follow up before they lapse" : "Nothing expiring soon", warning: q.expiringSoon > 0, icon: TimerReset, tone: "amber", onClick: () => go("crm/quotations") },
          ]}
        />
      </section>
    </div>
  );
}
