import { ArrowDownToLine, ChartColumnBig } from "lucide-react";
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "../../../components/ui/button";
import { compact } from "../../../lib/formatters";
import { downloadRowsCsv } from "../../../lib/export";
import { ClosedState, famLabel, Widget } from "../components";
import { attainment, fmtNum, fmtPct, fmtWeekday } from "../lib/production";
import { t } from "../i18n";
import { FAMILY_UNIT, type Family, type SeriesBucket, type SeriesResponse } from "../types";

const ACTUAL = "#0080b8";
const PLAN = "#9481ad";

/** Bars = good output, line = plan. Hourly for one day (with the 19:00 shift marker), daily for longer ranges. */
export function OutputChart({ data, isPending, isError, onRetry, targeted }: {
  data?: SeriesResponse;
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
  targeted?: boolean;
}) {
  const hourly = data?.granularity === "hour";
  const night = hourly ? data?.buckets.find((b, i) => i > 0 && b.shift === "night" && data.buckets[i - 1].shift === "day") : undefined;
  const exportCsv = () => data && downloadRowsCsv(
    "production-vs-plan",
    [hourly ? "Hour" : "Day", "Plan (kg)", "Good output (kg)", "Attainment", ...Object.keys(FAMILY_UNIT).map((f) => `${famLabel(f as Family)} (${FAMILY_UNIT[f as Family]})`)],
    data.buckets.map((b) => [
      hourly ? `${fmtWeekday(b.start)} ${b.label}` : b.label, String(b.plannedKg), b.producedKg === null ? "" : String(b.producedKg),
      b.producedKg === null ? "" : fmtPct(attainment(b.producedKg, b.plannedKg)),
      ...(Object.keys(FAMILY_UNIT) as Family[]).map((f) => (b.byFamily[f] ? String(Math.round(b.byFamily[f]!.qty)) : "")),
    ]),
  );
  return (
    <Widget
      id="prd-output" icon={ChartColumnBig} title={t("prd.chart.title")}
      sub={data ? t(hourly ? "prd.chart.hourly" : "prd.chart.daily") : undefined}
      className={targeted ? "is-targeted" : undefined}
      isPending={isPending && !data} isError={isError && !data} onRetry={onRetry}
      actions={<Button size="sm" variant="outline" onClick={exportCsv} disabled={!data?.buckets.length}><ArrowDownToLine size={13} />{t("prd.exportCsv")}</Button>}
    >
      {data && (data.closed ? <ClosedState reason={data.closed} /> : !data.buckets.length ? <p className="prd-empty">{t("prd.noData")}</p> : (
        <>
          <div className="prd-chart-scroll" tabIndex={0} role="img" aria-label={t("prd.chart.label")}>
            <div className="prd-chart" style={{ minWidth: hourly ? data.buckets.length * 30 : undefined }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={data.buckets.map((b) => ({ ...b, planLine: b.closed ? null : b.plannedKg }))} margin={{ left: -12, right: 8, top: 16, bottom: 0 }} barCategoryGap="22%">
                  <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 5" />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fill: "var(--chart-label)", fontSize: 10 }} minTickGap={8} dy={6} interval={hourly ? 1 : "preserveStartEnd"} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fill: "var(--chart-label)", fontSize: 10 }} tickFormatter={(v: number) => compact(v)} width={56} tickCount={4} />
                  <Tooltip cursor={{ fill: "hsl(var(--muted) / .6)" }} content={({ active, payload }) => active && payload?.length ? <ChartTip b={payload[0].payload as SeriesBucket} hourly={hourly} /> : null} />
                  {night && (
                    <ReferenceLine x={night.label} stroke="var(--chart-label)" strokeDasharray="2 4" label={{ value: t("prd.chart.shiftChange"), position: "insideTopRight", fill: "var(--chart-label)", fontSize: 10 }} />
                  )}
                  <Bar dataKey="producedKg" name={t("prd.chart.actual")} fill={ACTUAL} radius={[5, 5, 0, 0]} maxBarSize={34} isAnimationActive={false} />
                  {/* Plan breaks on closed days instead of dipping to zero. */}
                  <Line dataKey="planLine" name={t("prd.chart.plan")} type={hourly ? "stepAfter" : "linear"} connectNulls={false} stroke={PLAN} strokeWidth={1.8} strokeDasharray="4 4" dot={hourly ? false : { r: 2.5, fill: PLAN, strokeWidth: 0 }} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="chart-legend year-legend">
            <span><i style={{ background: ACTUAL }} />{t("prd.chart.actual")}</span>
            <span><i style={{ background: PLAN }} />{t("prd.chart.plan")}</span>
            <span className="ml-auto text-muted-foreground">{t("prd.chart.kg")}</span>
          </div>
        </>
      ))}
    </Widget>
  );
}

function ChartTip({ b, hourly }: { b: SeriesBucket; hourly: boolean }) {
  const fams = Object.entries(b.byFamily) as [Family, { kg: number; qty: number }][];
  return (
    <div className="chart-tooltip prd-tip">
      <p className="mb-2 font-medium">{hourly ? `${b.label} · ${fmtWeekday(b.start)}` : fmtWeekday(b.start)}</p>
      {b.closed ? <p className="text-muted-foreground">{t("prd.chart.closed")}</p> : (
        <>
          <p className="flex justify-between gap-6"><span style={{ color: ACTUAL }}>{t("prd.chart.actual")}</span><b>{b.producedKg === null ? t("prd.chart.future") : `${fmtNum(b.producedKg)} kg`}</b></p>
          <p className="mt-1 flex justify-between gap-6"><span style={{ color: PLAN }}>{t("prd.chart.plan")}</span><b>{fmtNum(b.plannedKg)} kg</b></p>
          {b.producedKg !== null && <p className="mt-1 flex justify-between gap-6"><span>{t("prd.chart.attain")}</span><b>{fmtPct(attainment(b.producedKg, b.plannedKg))}</b></p>}
          {fams.length > 0 && (
            <ul className="mt-2 border-t border-border pt-2">
              {fams.filter(([, v]) => v.kg > 0).map(([f, v]) => (
                <li key={f} className="flex justify-between gap-6 text-[11px]">
                  <span className="text-muted-foreground">{famLabel(f)}</span>
                  {/* Primary unit per family — never summed across families. */}
                  <span>{FAMILY_UNIT[f] === "kg" ? `${fmtNum(v.kg)} kg` : `${fmtNum(v.qty)} ${FAMILY_UNIT[f]} · ${fmtNum(v.kg)} kg`}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
