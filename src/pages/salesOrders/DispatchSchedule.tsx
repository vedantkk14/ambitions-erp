import { useMemo } from "react";
import { MapPin, Truck, User } from "lucide-react";
import { Button } from "../../components/ui/button";
import { DateRangePicker } from "../../components/ui/calendar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { DataState } from "../../components/ui/async-state";
import { useDispatchList } from "../../hooks/useDispatches";
import { replaceQuery, useHashRoute } from "../../lib/route";
import { addDays, dubaiToday, longDate, quantity } from "../../lib/formatters";
import {
  dispatchStatuses,
  dispatchStatusLabels,
  openDispatchStatuses,
  warehouses,
  type Dispatch,
  type DispatchListParams,
} from "../../types/dispatch";
import { DispatchStatusBadge } from "./shared";

type Bucket = "overdue" | "today" | "tomorrow" | "week" | "later" | "done";
const bucketLabels: Record<Bucket, string> = {
  overdue: "Overdue",
  today: "Today",
  tomorrow: "Tomorrow",
  week: "This week",
  later: "Later",
  done: "Completed earlier",
};
const bucketOrder: Bucket[] = ["overdue", "today", "tomorrow", "week", "later", "done"];

function bucketOf(ds: Dispatch, today: string): Bucket {
  const open = openDispatchStatuses.includes(ds.status);
  if (ds.plannedDate < today) return open ? "overdue" : "done";
  if (ds.plannedDate === today) return "today";
  if (ds.plannedDate === addDays(today, 1)) return "tomorrow";
  if (ds.plannedDate <= addDays(today, 6)) return "week";
  return "later";
}

function readParams(query: URLSearchParams): DispatchListParams {
  const status = query.get("dstatus") ?? "open";
  return {
    status: status === "all" || status === "open" || (dispatchStatuses as readonly string[]).includes(status) ? (status as DispatchListParams["status"]) : "open",
    warehouse: query.get("wh") ?? "",
    from: query.get("dsfrom") ?? "",
    to: query.get("dsto") ?? "",
  };
}

const summaryOf = (ds: Dispatch) => {
  const first = ds.lines[0];
  if (!first) return "No items";
  return `${quantity(first.qty)} ${first.uom} ${first.description}${ds.lines.length > 1 ? ` + ${ds.lines.length - 1} more` : ""}`;
};

export function DispatchSchedule() {
  const { query } = useHashRoute();
  const params = useMemo(() => readParams(query), [query]);
  const list = useDispatchList(params);
  const today = dubaiToday();
  const grouped = useMemo(() => {
    const map = new Map<Bucket, Dispatch[]>();
    for (const ds of list.data ?? []) {
      const bucket = bucketOf(ds, today);
      map.set(bucket, [...(map.get(bucket) ?? []), ds]);
    }
    map.get("done")?.reverse();
    return map;
  }, [list.data, today]);
  // The five planning columns always show; "Completed earlier" only when there is something in it.
  const columns = bucketOrder.filter((bucket) => bucket !== "done" || grouped.has("done"));
  const open = (id: string) => replaceQuery({ ds: id });
  const filtered = params.status !== "open" || params.warehouse || params.from || params.to;

  return (
    <section className="dashboard-card !p-0 overflow-hidden" aria-label="Dispatch schedule">
      <div className="flex flex-wrap items-end gap-2 px-4 pt-5 sm:px-6">
        <div className="q-field w-[calc(50%-4px)] md:w-48">
          <label htmlFor="ds-status">Status</label>
          <Select value={params.status} onValueChange={(value) => replaceQuery({ dstatus: value === "open" ? undefined : value })}>
            <SelectTrigger id="ds-status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Open (not delivered)</SelectItem>
              <SelectItem value="all">All statuses</SelectItem>
              {dispatchStatuses.map((s) => <SelectItem key={s} value={s}>{dispatchStatusLabels[s]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="q-field w-[calc(50%-4px)] md:w-56">
          <label htmlFor="ds-wh">Warehouse</label>
          <Select value={params.warehouse || "all"} onValueChange={(value) => replaceQuery({ wh: value === "all" ? undefined : value })}>
            <SelectTrigger id="ds-wh"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All warehouses</SelectItem>
              {warehouses.map((w) => <SelectItem key={w} value={w}>{w}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="q-field w-full md:w-64">
          <span className="q-field-label">Planned date</span>
          <DateRangePicker
            label="Any date"
            value={{ from: params.from, to: params.to }}
            onChange={(range) => replaceQuery({ dsfrom: range.from || undefined, dsto: range.to || undefined })}
          />
        </div>
        {filtered && (
          <Button variant="ghost" className="h-11" onClick={() => replaceQuery({ dstatus: undefined, wh: undefined, dsfrom: undefined, dsto: undefined })}>
            Clear filters
          </Button>
        )}
      </div>

      <div className="mt-5 px-4 pb-6 sm:px-6">
        {list.isPending ? (
          <div className="grid gap-4 lg:grid-cols-5" role="status" aria-label="Loading dispatches">
            {[1, 2, 3, 4, 5].map((key) => (
              <div key={key} className="space-y-3">
                <div className="skeleton h-5 w-24" />
                <div className="skeleton h-28 w-full" />
              </div>
            ))}
          </div>
        ) : list.isError ? (
          <DataState error onRetry={() => list.refetch()} />
        ) : !list.data.length ? (
          <div>
            <DataState title={filtered ? "No dispatches match these filters." : "No dispatches yet."} />
            <div className="-mt-6 flex justify-center">
              {filtered ? (
                <Button variant="outline" className="h-11" onClick={() => replaceQuery({ dstatus: undefined, wh: undefined, dsfrom: undefined, dsto: undefined })}>Clear filters</Button>
              ) : (
                <Button className="h-11" onClick={() => replaceQuery({ view: undefined, status: "active" })}>
                  <Truck size={15} /> Find orders to dispatch
                </Button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop board: one column per time bucket, scrolling inside the card if needed. */}
            <div className="hidden gap-4 overflow-x-auto pb-2 lg:grid" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(180px, 1fr))` }}>
              {columns.map((bucket) => (
                <div key={bucket} className="min-w-0 rounded-2xl bg-muted/50 p-2.5" aria-labelledby={`dsb-${bucket}`}>
                  <h3 id={`dsb-${bucket}`} className="mb-2.5 flex items-center justify-between px-1 text-xs font-semibold">
                    <span className={bucket === "overdue" && grouped.has("overdue") ? "text-accent" : undefined}>{bucketLabels[bucket]}</span>
                    <span className="count-chip">{grouped.get(bucket)?.length ?? 0}</span>
                  </h3>
                  <ul className="space-y-2.5">
                    {(grouped.get(bucket) ?? []).map((ds) => (
                      <li key={ds.id}><DispatchCard ds={ds} onOpen={open} /></li>
                    ))}
                    {!grouped.get(bucket)?.length && <li className="px-1 py-6 text-center text-[11px] text-muted-foreground">Nothing planned</li>}
                  </ul>
                </div>
              ))}
            </div>
            {/* Phones and tablets: one list with the same headings. */}
            <div className="space-y-5 lg:hidden">
              {bucketOrder.filter((bucket) => grouped.has(bucket)).map((bucket) => (
                <section key={bucket} aria-labelledby={`dsm-${bucket}`}>
                  <h3 id={`dsm-${bucket}`} className="mb-2 flex items-center gap-2 text-xs font-semibold">
                    <span className={bucket === "overdue" ? "text-accent" : undefined}>{bucketLabels[bucket]}</span>
                    <span className="count-chip">{grouped.get(bucket)!.length}</span>
                  </h3>
                  <ul className="grid gap-2.5 md:grid-cols-2">
                    {grouped.get(bucket)!.map((ds) => (
                      <li key={ds.id}><DispatchCard ds={ds} onOpen={open} /></li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

export function DispatchCard({ ds, onOpen }: { ds: Dispatch; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(ds.id)}
      className="block w-full min-w-0 rounded-2xl border border-border bg-card p-3 text-left shadow-sm transition-shadow hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      aria-label={`${ds.dispatchNo} for ${ds.salesOrderNumber}, ${dispatchStatusLabels[ds.status]}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="whitespace-nowrap text-sm font-semibold">{ds.dispatchNo}</span>
        <DispatchStatusBadge status={ds.status} />
      </div>
      <p className="mt-1.5 truncate text-xs font-medium">{ds.salesOrderNumber} · {ds.customerName}</p>
      <p className="mt-1 flex items-center gap-1 truncate text-[11px] text-muted-foreground"><MapPin size={11} className="shrink-0" /> <span className="truncate">{ds.siteAddress || "No site"}</span></p>
      <p className="mt-1 truncate text-[11px] text-muted-foreground">{summaryOf(ds)}</p>
      <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2 text-[11px] text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1 truncate"><User size={11} className="shrink-0" /> <span className="truncate">{ds.vehicleNo || "No vehicle"} · {ds.driverName || "No driver"}</span></span>
        <span className="shrink-0">{longDate(ds.plannedDate).slice(0, 6)}</span>
      </div>
    </button>
  );
}
