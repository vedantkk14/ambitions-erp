import { Wallet, ChevronRight } from "lucide-react";
import {
  BarChart,
  Bar,
  ResponsiveContainer,
  Tooltip,
  ReferenceLine,
  XAxis,
} from "recharts";
import { useCashFlow } from "../../hooks/use-dashboard";
import { currency } from "../../lib/formatters";
import { CardSkeleton, DataState } from "../ui/async-state";
import { Button } from "../ui/button";
export function CashOnHandCard({ onPayments }: { onPayments: () => void }) {
  const { data, isPending, isError, refetch } = useCashFlow();
  if (isPending) return <CardSkeleton className="cash-card" />;
  if (isError || !data)
    return (
      <section className="dashboard-card cash-card">
        <DataState error onRetry={() => refetch()} />
      </section>
    );
  return (
    <section className="dashboard-card cash-card" aria-labelledby="cash-title">
      <div className="card-heading">
        <div>
          <span className="card-icon">
            <Wallet size={14} />
          </span>
          <h2 id="cash-title">Orders vs purchases</h2>
        </div>
        <Button variant="outline" size="sm" onClick={onPayments}>
          Activity
          <ChevronRight size={12} />
        </Button>
      </div>
      <div className="cash-value">{currency(data.balance)}</div>
      <span className="trend-chip">
        {currency(data.change)}{" "}
        <span className="font-normal">purchases committed in 14 days</span>
      </span>
      {data.series.length ? (
        <div
          className="cash-chart"
          role="img"
          aria-label="Customer orders booked and purchase orders committed over the last fourteen days"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data.series}
              stackOffset="sign"
              margin={{ left: 0, right: 0, top: 8, bottom: 0 }}
              barCategoryGap="15%"
            >
              <XAxis dataKey="date" hide />
              <ReferenceLine y={0} stroke="var(--chart-grid)" />
              <Tooltip
                cursor={{ fill: "var(--chart-hover)" }}
                contentStyle={{
                  background: "hsl(var(--card))",
                  border: "1px solid hsl(var(--border))",
                  borderRadius: 12,
                  fontSize: 12,
                }}
                formatter={(value: number, name: string) => [
                  currency(Math.abs(value)),
                  name,
                ]}
              />
              <Bar
                dataKey="incoming"
                name="Orders booked"
                stackId="cash"
                fill="#35875a"
                radius={[2, 2, 0, 0]}
                isAnimationActive={false}
              />
              <Bar
                dataKey="outgoing"
                name="Purchases"
                stackId="cash"
                fill="#d78063"
                radius={[0, 0, 2, 2]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <DataState />
      )}
      <div className="chart-legend">
        <span>
          <i className="bg-positive" />
          Orders booked
        </span>
        <span>
          <i className="bg-[#d78063]" />
          Purchases
        </span>
        <span className="ml-auto text-muted-foreground">Last 14 days</span>
      </div>
    </section>
  );
}
