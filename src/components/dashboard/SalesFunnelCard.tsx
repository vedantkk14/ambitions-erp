import { Filter, ChevronRight, TrendingUp } from "lucide-react";
import { useSalesFunnel } from "../../hooks/use-dashboard";
import { compactCurrency } from "../../lib/formatters";
import { Button } from "../ui/button";
import { CardSkeleton, DataState } from "../ui/async-state";
export function SalesFunnelCard({ onBoard }: { onBoard: () => void }) {
  const { data, isPending, isError, refetch } = useSalesFunnel();
  if (isPending) return <CardSkeleton className="funnel-card" />;
  if (isError || !data)
    return (
      <section className="dashboard-card funnel-card">
        <DataState error onRetry={() => refetch()} />
      </section>
    );
  return (
    <section
      className="dashboard-card funnel-card"
      aria-labelledby="funnel-title"
    >
      <div className="card-heading">
        <div>
          <span className="card-icon">
            <Filter size={14} />
          </span>
          <h2 id="funnel-title">Sales funnel</h2>
        </div>
        <Button variant="outline" size="sm" onClick={onBoard}>
          Board
          <ChevronRight size={12} />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground mt-3">
        From first conversation to confirmed order.
      </p>
      <div className="funnel-rows">
        {data.length ? (
          data.map((stage) => (
            <button className="funnel-row" key={stage.stage} onClick={onBoard}>
              <div className="funnel-label">
                <span className="text-xs font-medium">{stage.stage}</span>
                <span className="text-[11px] text-muted-foreground">
                  {stage.count} orders
                </span>
              </div>
              <div
                className="funnel-bar"
                role="meter"
                aria-label={`${stage.stage} pipeline share`}
                aria-valuenow={stage.percent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span
                  style={{
                    width: `${stage.percent}%`,
                    background: stage.color,
                  }}
                />
              </div>
              <span className="funnel-value">
                {compactCurrency(stage.value)}
              </span>
            </button>
          ))
        ) : (
          <DataState />
        )}
      </div>
      <div className="funnel-footer">
        <span className="flex items-center gap-1.5">
          <TrendingUp size={13} className="text-positive" />
          <b className="text-positive font-medium">25% conversion</b>
        </span>
        <span className="text-muted-foreground">Looking good this month</span>
      </div>
    </section>
  );
}
