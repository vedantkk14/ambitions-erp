import { useDashboardSummary } from "../hooks/use-dashboard";
import { GreetingCard } from "../components/dashboard/GreetingCard";
import { CashOnHandCard } from "../components/dashboard/CashOnHandCard";
import { KpiCard } from "../components/dashboard/KpiCard";
import { YearAtAGlanceCard } from "../components/dashboard/YearAtAGlanceCard";
import { SalesFunnelCard } from "../components/dashboard/SalesFunnelCard";
import { ProductionOrders } from "../components/dashboard/ProductionOrders";
import { CardSkeleton, DataState } from "../components/ui/async-state";
import type { ProductionOrder } from "../types";
import type { WorkspaceAction } from "../components/layout/WorkspaceDialogs";
export function DashboardPage({
  onAction,
  onOrder,
  onNavigate,
}: {
  onAction: (a: WorkspaceAction) => void;
  onOrder: (o: ProductionOrder) => void;
  /** Hash route of a real module page, e.g. "production/work-orders". */
  onNavigate: (route: string) => void;
}) {
  const { data, isPending, isError, refetch } = useDashboardSummary();
  return (
    <div className="dashboard-grid">
      <GreetingCard
        onSchedule={() => onAction("schedule")}
        onPipeline={() => onAction("pipeline")}
        onAttention={() => onAction("notifications")}
      />
      <CashOnHandCard onPayments={() => onAction("payments")} />
      <div className="kpi-grid">
        {isPending ? (
          ["a", "b", "c", "d"].map((key) => <CardSkeleton key={key} />)
        ) : isError ? (
          <div className="dashboard-card col-span-full">
            <DataState error onRetry={() => refetch()} />
          </div>
        ) : data?.kpis.length ? (
          data.kpis.map((kpi) => (
            <KpiCard
              key={kpi.id}
              kpi={kpi}
              onClick={() => onAction(kpi.id as WorkspaceAction)}
            />
          ))
        ) : (
          <div className="dashboard-card col-span-full">
            <DataState />
          </div>
        )}
      </div>
      <YearAtAGlanceCard />
      <SalesFunnelCard onBoard={onNavigate} />
      <ProductionOrders
        onOrder={onOrder}
        onViewAll={() => onNavigate("production/work-orders")}
      />
    </div>
  );
}
