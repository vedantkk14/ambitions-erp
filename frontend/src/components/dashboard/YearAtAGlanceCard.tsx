import { useState } from "react";
import { ChartNoAxesCombined, TrendingUp } from "lucide-react";
import * as Tabs from "@radix-ui/react-tabs";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import { useYearPerformance } from "../../hooks/use-dashboard";
import {
  compact,
  compactCurrency,
  currency,
  number,
} from "../../lib/formatters";
import { CardSkeleton, DataState } from "../ui/async-state";
export function YearAtAGlanceCard() {
  const [mode, setMode] = useState("revenue");
  const { data, isPending, isError, refetch } = useYearPerformance();
  if (isPending) return <CardSkeleton className="year-card" />;
  if (isError || !data)
    return (
      <section className="dashboard-card year-card">
        <DataState error onRetry={() => refetch()} />
      </section>
    );
  return (
    <section className="dashboard-card year-card" aria-labelledby="year-title">
      <div className="card-heading year-heading">
        <div>
          <span className="card-icon">
            <ChartNoAxesCombined size={14} />
          </span>
          <h2 id="year-title">Year at a glance</h2>
          <span className="year-label">{data.year}</span>
        </div>
        <Tabs.Root value={mode} onValueChange={setMode}>
          <Tabs.List className="segment" aria-label="Chart metric">
            <Tabs.Trigger value="revenue" aria-controls="year-chart">
              Orders & purchases
            </Tabs.Trigger>
            <Tabs.Trigger value="units" aria-controls="year-chart">
              Units produced
            </Tabs.Trigger>
          </Tabs.List>
        </Tabs.Root>
      </div>
      <div className="year-summary">
        <span className="text-[25px] font-semibold tracking-[-1px]">
          {mode === "revenue"
            ? compactCurrency(data.revenue)
            : number(data.units)}
        </span>
        {mode === "revenue" ? (
          <>
            <span className="trend-chip">
              <TrendingUp size={11} />
              {data.growth}
            </span>
            <span className="text-xs text-muted-foreground">orders booked vs same time last year</span>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">good units, year to date</span>
        )}
      </div>
      {data.series.length ? (
        <div
          id="year-chart"
          className="year-chart"
          role="img"
          aria-label={
            mode === "revenue"
              ? `Monthly customer orders booked and purchase orders committed in AED for ${data.year}`
              : `Monthly good units produced and work-order quantity planned for ${data.year}`
          }
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={data.series}
              margin={{ left: -20, right: 10, top: 15, bottom: 0 }}
            >
              <defs>
                <linearGradient id="revenueFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0098db" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="#0098db" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="costFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#9dbab0" stopOpacity={0.14} />
                  <stop offset="100%" stopColor="#9dbab0" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid
                vertical={false}
                stroke="var(--chart-grid)"
                strokeDasharray="3 5"
              />
              <XAxis
                dataKey="month"
                axisLine={false}
                tickLine={false}
                tick={{ fill: "var(--chart-label)", fontSize: 10 }}
                minTickGap={18}
                dy={7}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fill: "var(--chart-label)", fontSize: 10 }}
                tickFormatter={mode === "revenue" ? compactCurrency : compact}
                tickCount={4}
                width={75}
              />
              <Tooltip
                content={({ active, payload, label }) =>
                  active && payload?.length ? (
                    <div className="chart-tooltip">
                      <p className="mb-2 font-medium">{label} {data.year}</p>
                      {payload.map((item) => (
                        <p
                          key={String(item.dataKey)}
                          className="mt-1 flex justify-between gap-6"
                        >
                          <span style={{ color: item.color }}>{item.name}</span>
                          <b>
                            {mode === "revenue"
                              ? currency(Number(item.value))
                              : number(Number(item.value))}
                          </b>
                        </p>
                      ))}
                    </div>
                  ) : null
                }
              />
              <Area
                type="monotone"
                dataKey={mode === "revenue" ? "cost" : "target"}
                name={mode === "revenue" ? "Purchases" : "Planned"}
                stroke="#9481ad"
                strokeWidth={1.8}
                strokeDasharray="4 4"
                fill="url(#costFill)"
                isAnimationActive={false}
              />
              <Area
                type="monotone"
                dataKey={mode === "revenue" ? "revenue" : "units"}
                name={mode === "revenue" ? "Orders booked" : "Units produced"}
                stroke="#0080b8"
                strokeWidth={2.4}
                fill="url(#revenueFill)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <DataState />
      )}
      <div className="chart-legend year-legend">
        <span>
          <i className="bg-[#0080b8]" />
          {mode === "revenue" ? "Orders booked" : "Units produced"}
        </span>
        <span>
          <i className="bg-[#9481ad]" />
          {mode === "revenue" ? "Purchases" : "Planned"}
        </span>
        <span className="ml-auto text-muted-foreground">Jan – Dec {data.year}</span>
      </div>
    </section>
  );
}
