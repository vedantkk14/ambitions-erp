import {
  Wallet,
  Factory,
  Tag,
  Check,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";
import { LineChart, Line, ResponsiveContainer } from "recharts";
import type { Kpi } from "../../types";
import { cn } from "../../lib/utils";
const icons = {
  revenue: Wallet,
  panels: Factory,
  orders: Tag,
  delivery: Check,
};
export function KpiCard({ kpi, onClick }: { kpi: Kpi; onClick: () => void }) {
  const Icon = icons[kpi.id as keyof typeof icons] ?? Tag;
  return (
    <button
      className={cn("dashboard-card kpi-card", `kpi-${kpi.variant}`)}
      onClick={onClick}
      aria-label={`View ${kpi.label}: ${kpi.value}`}
    >
      <div className="kpi-title">
        <span className="kpi-icon">
          <Icon size={14} strokeWidth={1.6} />
        </span>
        <h2>{kpi.label}</h2>
        {kpi.id === "panels" && <span className="kpi-period">14 days</span>}
      </div>
      <div className="kpi-middle">
        <p className="kpi-value">{kpi.value}</p>
        <div className="sparkline" aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={kpi.points}>
              <Line
                type="monotone"
                dataKey="value"
                stroke={
                  kpi.variant === "dark"
                    ? "#dce6df"
                    : kpi.variant === "blue"
                      ? "#56748e"
                      : kpi.trend === "warning"
                        ? "#aa8a65"
                        : "#498569"
                }
                strokeWidth={1.7}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      <p
        data-trend={kpi.trend}
        className={cn(
          "kpi-caption",
          kpi.trend === "positive" && "text-positive",
          kpi.trend === "warning" && "text-[#957024]",
        )}
      >
        {kpi.trend === "positive" ? (
          <TrendingUp size={12} />
        ) : kpi.trend === "warning" ? (
          <TriangleAlert size={12} />
        ) : (
          <span className="caption-dot" />
        )}
        {kpi.caption}
      </p>
    </button>
  );
}
