import { CalendarDays, GitBranch, MoveUpRight } from "lucide-react";
import { useDashboardSummary } from "../../hooks/use-dashboard";
import { useClock } from "../../hooks/use-clock";
import { Button } from "../ui/button";
import { CardSkeleton, DataState } from "../ui/async-state";
import { OperationsTimeline } from "./OperationsTimeline";
import { useAuth } from "../../shared/auth/AuthProvider";
export function GreetingCard({
  onSchedule,
  onPipeline,
  onAttention,
}: {
  onSchedule: () => void;
  onPipeline: () => void;
  onAttention: () => void;
}) {
  const { data, isPending, isError, refetch } = useDashboardSummary();
  const clock = useClock();
  const { user } = useAuth();
  if (isPending) return <CardSkeleton className="greeting-card" />;
  if (isError || !data)
    return (
      <div className="dashboard-card greeting-card">
        <DataState error onRetry={() => refetch()} />
      </div>
    );
  return (
    <section
      className="dashboard-card greeting-card"
      aria-labelledby="greeting-title"
    >
      <div className="greeting-top">
        <div>
          <p className="eyebrow text-accent">{clock.date}</p>
          <h2 id="greeting-title" className="greeting-title">
            {clock.greeting}, {user?.full_name.split(" ")[0]}
            <span className="text-accent">.</span>
          </h2>
        </div>
        <div className="greeting-actions">
          <Button size="sm" onClick={onSchedule}>
            <CalendarDays size={13} />
            Open schedule
          </Button>
          <Button size="sm" variant="outline" onClick={onPipeline}>
            <GitBranch size={13} />
            Pipeline
          </Button>
        </div>
      </div>
      <p className="greeting-summary">{data.summary}</p>
      {data.behind > 0 && (
        <button className="attention-link" onClick={onAttention}>
          {data.behind === 1 ? "1 work order needs" : `${data.behind} work orders need`} a look{" "}
          <MoveUpRight size={11} />
        </button>
      )}
      {data.events.length ? (
        <OperationsTimeline events={data.events} />
      ) : (
        <DataState title="No work orders start or finish today." />
      )}
      <div className="greeting-footer">
        <span className="small-status-dot" />A little clarity. A lot of
        progress.
      </div>
    </section>
  );
}
