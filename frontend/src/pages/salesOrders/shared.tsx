import { StatusBadge, type BadgeTone } from "../../components/sales/ui";
import { daysBetween, dubaiToday, longDate } from "../../lib/formatters";
import { salesOrderStatusLabels, type SalesOrderStatus } from "../../types/salesOrder";
import { dispatchStatusLabels, type DispatchStatus } from "../../types/dispatch";

export const base = "crm/orders";

const tones: Record<SalesOrderStatus, BadgeTone> = {
  draft: "outline",
  confirmed: "blue",
  on_hold_credit: "red",
  awaiting_advance: "amber",
  in_production: "blue",
  ready_to_dispatch: "purple",
  partially_dispatched: "purple",
  dispatched: "green",
  partially_invoiced: "green",
  invoiced: "green",
  closed: "muted",
  closed_short: "muted",
  cancelled: "muted",
};
export function SalesOrderStatusBadge({ status }: { status: SalesOrderStatus }) {
  return <StatusBadge label={salesOrderStatusLabels[status]} tone={tones[status]} />;
}

const dispatchTones: Record<DispatchStatus, BadgeTone> = {
  planned: "amber",
  loaded: "blue",
  in_transit: "purple",
  delivered: "green",
  cancelled: "muted",
};
export function DispatchStatusBadge({ status }: { status: DispatchStatus }) {
  return <StatusBadge label={dispatchStatusLabels[status]} tone={dispatchTones[status]} />;
}

/** Small red "3d late" badge. */
export function LateBadge({ days }: { days: number }) {
  if (days <= 0) return null;
  return (
    <span className="ml-1.5 inline-flex shrink-0 items-center rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent">
      {days}d late
    </span>
  );
}

/** Delivery date with a late badge when it has passed and the order isn't fully dispatched. */
export function DeliveryDate({ date, delayed, daysLate }: { date: string; delayed: boolean; daysLate?: number }) {
  const days = delayed ? daysLate ?? Math.max(1, daysBetween(date, dubaiToday())) : 0;
  return (
    <span className="inline-flex flex-wrap items-center whitespace-nowrap">
      <span className={delayed ? "font-medium text-accent" : undefined}>{longDate(date)}</span>
      <LateBadge days={days} />
    </span>
  );
}
