import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, ArrowUpRight } from "lucide-react";
import { useClock } from "../../hooks/use-clock";
import { useFloorStatus } from "../../features/production/hooks";

const PAGE_ACTIONS_SLOT = "page-header-actions";
const PAGE_DESCRIPTION_SLOT = "page-header-description";

/** Renders page-level actions next to the title, or a one-line description under it. */
export function PageHeaderSlot({ slot, children }: { slot: "actions" | "description"; children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setTarget(document.getElementById(slot === "actions" ? PAGE_ACTIONS_SLOT : PAGE_DESCRIPTION_SLOT));
  }, [slot]);
  return target ? createPortal(children, target) : null;
}
export function PageHeader({
  active,
  onSchedule,
  group,
}: {
  active: string;
  onSchedule: () => void;
  group?: string;
}) {
  const clock = useClock();
  // Same work-order data as the Production dashboard, so the counts always match.
  const { data } = useFloorStatus();
  return (
    <div className="page-heading">
      <div className="min-w-0 flex-1">
        <div className="breadcrumb">
          <span>Dubai Investment Park</span>
          <ChevronRight size={12} />
          {group && group !== active && <><span>{group}</span><ChevronRight size={12} /></>}
          <span className="text-foreground">{active}</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <h1>{active}</h1>
          {/* Pages fill these through <PageHeaderSlot>; both stay empty otherwise. */}
          <div id={PAGE_ACTIONS_SLOT} className="flex flex-wrap items-center gap-2 empty:hidden" />
        </div>
        <div id={PAGE_DESCRIPTION_SLOT} className="empty:hidden" />
      </div>
      <button
        className="live-status"
        onClick={onSchedule}
        aria-label="View live production schedule"
      >
        <div className="flex items-center gap-2 pr-4">
          <span className="status-dot" />
          <span className="text-xs font-semibold tabular-nums">
            {clock.time}
          </span>
          <span className="text-[10px] text-muted-foreground">GST</span>
        </div>
        <div className="live-status-copy">
          <span className="font-medium text-xs">On the floor</span>
          <span className="text-[11px] text-muted-foreground">
            {data
              ? `${data.floor} orders · ${data.onTrack} on track · ${data.behind} behind`
              : "Loading production status…"}
          </span>
        </div>
        <div className="status-track">
          <span />
        </div>
        <ArrowUpRight size={14} className="text-muted-foreground" />
      </button>
    </div>
  );
}
