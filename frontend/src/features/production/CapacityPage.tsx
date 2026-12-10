import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { StatusBadge, type BadgeTone } from "../../components/sales/ui";
import { Sheet } from "../../components/ui/sheet";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { engineeringApi } from "./api/engineering";
import { capacityApi, type CapacityBooking } from "./api/capacity";
import { replaceQuery, useHashRoute } from "../../lib/route";
import type { CapacityCell } from "./types";

const MAX_DAYS = 31;
const DEFAULT_SPAN = 14; // today + 13

function toISODate(d: Date) {
  return d.toISOString().slice(0, 10);
}
function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}
function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  let d = from;
  let guard = 0;
  while (d <= to && guard < 400) {
    out.push(d);
    d = addDays(d, 1);
    guard += 1;
  }
  return out;
}
function weekdayLabel(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-AE", { weekday: "short", timeZone: "Asia/Dubai" });
}
function dayOfMonth(iso: string) {
  return new Date(`${iso}T00:00:00`).getDate();
}

type LoadBand = "calm" | "busy" | "full" | "overloaded";
const LOAD_TONE: Record<LoadBand, BadgeTone> = { calm: "green", busy: "amber", full: "purple", overloaded: "red" };
function loadBand(pct: number): LoadBand {
  if (pct > 100) return "overloaded";
  if (pct >= 90) return "full";
  if (pct >= 70) return "busy";
  return "calm";
}

/** Planner's at-a-glance view of work centre load, before planning or rescheduling work orders.
 * Backed by `GET /api/v1/production/work-orders/capacity/` (CapacitySerializer): totals only, per
 * work centre per day — no per-cell booking list, so the side panel falls back through
 * `capacityApi.bookings` (see api/capacity.ts for the real gap this works around). */
export function CapacityPage() {
  const { query } = useHashRoute();
  const today = toISODate(new Date());
  const from = query.get("from") || today;
  const to = query.get("to") || addDays(from, DEFAULT_SPAN - 1);
  const wcParam = query.get("wc") || "";
  const selectedIds = wcParam ? wcParam.split(",").map(Number).filter((n) => !Number.isNaN(n)) : [];
  const unit = query.get("unit") === "hours" ? "hours" : "pct";

  const fullRangeDays = dateRange(from, to);
  const tooLong = fullRangeDays.length > MAX_DAYS;
  const effectiveTo = tooLong ? addDays(from, MAX_DAYS - 1) : to;
  const days = dateRange(from, effectiveTo);

  const centres = useQuery({
    queryKey: ["capacity", "work-centres"],
    queryFn: () => engineeringApi.list("work-centres"),
  });
  const activeCentres = (centres.data ?? []).filter((c) => c.is_active);
  const rowsCentres = selectedIds.length ? activeCentres.filter((c) => selectedIds.includes(c.id)) : activeCentres;
  const centreIds = rowsCentres.map((c) => c.id).sort((a, b) => a - b);

  const grid = useQuery({
    queryKey: ["capacity", "grid", { from, effectiveTo, centreIds }],
    enabled: centreIds.length > 0,
    queryFn: () => capacityApi.list({ work_centre_ids: centreIds, date_from: from, date_to: effectiveTo }),
  });

  const [panel, setPanel] = useState<{ workCentreId: number; workCentreName: string; date: string } | null>(null);

  const cellMap = new Map<string, CapacityCell>();
  for (const cell of grid.data ?? []) cellMap.set(`${cell.work_centre_id}|${cell.date}`, cell);

  let overloadedCount = 0;
  let utilSum = 0;
  let utilCount = 0;
  const centreAverages = new Map<number, { sum: number; count: number }>();
  for (const cell of grid.data ?? []) {
    if (Number(cell.available_minutes) === 0) continue;
    const pct = Number(cell.utilisation_pct ?? 0);
    if (pct > 100) overloadedCount += 1;
    utilSum += pct;
    utilCount += 1;
    const acc = centreAverages.get(cell.work_centre_id) ?? { sum: 0, count: 0 };
    acc.sum += pct;
    acc.count += 1;
    centreAverages.set(cell.work_centre_id, acc);
  }
  const avgUtil = utilCount ? utilSum / utilCount : 0;
  let mostLoaded: { name: string; avg: number } | null = null;
  for (const [id, acc] of centreAverages) {
    const avg = acc.sum / acc.count;
    if (!mostLoaded || avg > mostLoaded.avg) {
      const name = rowsCentres.find((c) => c.id === id)?.name ?? `Work centre ${id}`;
      mostLoaded = { name, avg };
    }
  }

  return (
    <section className="dashboard-card min-w-0 space-y-4 p-4 sm:p-6">
      <div>
        <h2 className="text-lg font-semibold">Capacity</h2>
        <p className="text-sm text-muted-foreground">Work centre load by day, before planning or rescheduling work orders.</p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">From
          <input
            type="date"
            className="q-input !w-auto mt-1"
            value={from}
            onChange={(e) => {
              const next = e.target.value;
              if (!next) return replaceQuery({ from: undefined });
              replaceQuery({ from: next, to: next > to ? next : undefined });
            }}
          />
        </label>
        <label className="text-sm">To
          <input
            type="date"
            className="q-input !w-auto mt-1"
            value={to}
            onChange={(e) => replaceQuery({ to: e.target.value || undefined })}
          />
        </label>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm">
              Work centres {selectedIds.length ? `(${selectedIds.length})` : "(all)"}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Work centres</span>
              {selectedIds.length > 0 && (
                <button type="button" className="text-xs text-primary underline-offset-4 hover:underline" onClick={() => replaceQuery({ wc: undefined })}>
                  Select all
                </button>
              )}
            </div>
            <div className="max-h-56 space-y-1 overflow-y-auto">
              {activeCentres.map((c) => {
                const checked = selectedIds.length === 0 || selectedIds.includes(c.id);
                return (
                  <label key={c.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const allIds = activeCentres.map((x) => x.id);
                        const base = selectedIds.length ? selectedIds : allIds;
                        const next = e.target.checked ? [...base, c.id] : base.filter((id) => id !== c.id);
                        replaceQuery({ wc: next.length && next.length < allIds.length ? next.join(",") : undefined });
                      }}
                    />
                    {c.code ? `${c.code} · ` : ""}{c.name ?? `Work centre ${c.id}`}
                  </label>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
        <div className="flex items-center gap-1 rounded-lg border border-border p-1">
          <Button size="sm" variant={unit === "pct" ? "default" : "ghost"} onClick={() => replaceQuery({ unit: undefined })}>Show %</Button>
          <Button size="sm" variant={unit === "hours" ? "default" : "ghost"} onClick={() => replaceQuery({ unit: "hours" })}>Show hours</Button>
        </div>
      </div>

      {tooLong && (
        <p className="text-sm text-accent" role="status">
          That range is longer than {MAX_DAYS} days; showing {from} to {effectiveTo}. Pick a shorter range to see the rest.
        </p>
      )}

      {centres.isPending ? (
        <CardSkeleton />
      ) : !activeCentres.length ? (
        <div className="flex min-h-40 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
          <p>No active work centres yet.</p>
          <a href="#production/work-centres" className="text-primary underline-offset-4 hover:underline">Set up work centres</a>
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <SummaryTile label="Overloaded cells" value={String(overloadedCount)} />
            <SummaryTile label="Most loaded work centre" value={mostLoaded ? `${mostLoaded.name} (${mostLoaded.avg.toFixed(0)}%)` : "—"} />
            <SummaryTile label="Average utilisation" value={utilCount ? `${avgUtil.toFixed(0)}%` : "—"} />
          </div>

          {grid.isPending ? (
            <CardSkeleton />
          ) : grid.isError ? (
            <DataState error onRetry={() => void grid.refetch()} />
          ) : !rowsCentres.length ? (
            <DataState title="No work centres match this filter." />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border" style={{ minWidth: 0 }}>
              <table className="w-full min-w-max border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40">
                    <th className="sticky left-0 z-10 min-w-[160px] bg-muted/40 p-2">Work centre</th>
                    {days.map((d) => (
                      <th key={d} className="min-w-[88px] p-2 text-center">
                        <div>{dayOfMonth(d)}</div>
                        <div className="text-[10px] font-normal text-muted-foreground">{weekdayLabel(d)}</div>
                      </th>
                    ))}
                    <th className="min-w-[88px] p-2 text-center">Avg</th>
                  </tr>
                </thead>
                <tbody>
                  {rowsCentres.map((centre) => {
                    const acc = centreAverages.get(centre.id);
                    return (
                      <tr key={centre.id} className="border-b border-border">
                        <td className="sticky left-0 z-10 bg-card p-2 font-medium">
                          {centre.code ? `${centre.code} · ` : ""}{centre.name ?? `Work centre ${centre.id}`}
                        </td>
                        {days.map((d) => {
                          const cell = cellMap.get(`${centre.id}|${d}`);
                          return (
                            <td key={d} className="p-1 text-center">
                              <CapacityCellView
                                cell={cell}
                                unit={unit}
                                onClick={() => setPanel({ workCentreId: centre.id, workCentreName: centre.name ?? `Work centre ${centre.id}`, date: d })}
                              />
                            </td>
                          );
                        })}
                        <td className="p-1 text-center text-xs text-muted-foreground">{acc ? `${(acc.sum / acc.count).toFixed(0)}%` : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border bg-muted/20">
                    <td className="sticky left-0 z-10 bg-muted/20 p-2 text-xs font-medium text-muted-foreground">Daily average</td>
                    {days.map((d) => {
                      let sum = 0;
                      let count = 0;
                      for (const centre of rowsCentres) {
                        const cell = cellMap.get(`${centre.id}|${d}`);
                        if (cell && Number(cell.available_minutes) > 0) {
                          sum += Number(cell.utilisation_pct ?? 0);
                          count += 1;
                        }
                      }
                      return (
                        <td key={d} className="p-1 text-center text-xs text-muted-foreground">
                          {count ? `${(sum / count).toFixed(0)}%` : "—"}
                        </td>
                      );
                    })}
                    <td className="p-1 text-center text-xs text-muted-foreground">{utilCount ? `${avgUtil.toFixed(0)}%` : "—"}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      )}

      {panel && (
        <CapacityPanel
          workCentreId={panel.workCentreId}
          workCentreName={panel.workCentreName}
          date={panel.date}
          cell={cellMap.get(`${panel.workCentreId}|${panel.date}`)}
          onClose={() => setPanel(null)}
        />
      )}
    </section>
  );
}

function CapacityCellView({ cell, unit, onClick }: { cell?: CapacityCell; unit: "pct" | "hours"; onClick: () => void }) {
  if (!cell) return <span className="text-xs text-muted-foreground">—</span>;
  const available = Number(cell.available_minutes);
  if (available === 0) {
    return (
      <button type="button" onClick={onClick} className="w-full rounded px-1 py-1 text-xs text-muted-foreground hover:bg-muted/60">
        Closed
      </button>
    );
  }
  const pct = Number(cell.utilisation_pct ?? 0);
  const booked = Number(cell.booked_minutes);
  const band = loadBand(pct);
  const label = unit === "hours" ? `${(booked / 60).toFixed(1)}/${(available / 60).toFixed(1)}h` : `${pct.toFixed(0)}%`;
  return (
    <button type="button" onClick={onClick} className="inline-flex w-full items-center justify-center gap-1 rounded px-1 py-1 hover:bg-muted/40">
      <StatusBadge label={label} tone={LOAD_TONE[band]} />
      {band === "overloaded" && <AlertTriangle size={12} className="text-accent" aria-label="Overloaded" />}
    </button>
  );
}

function SummaryTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="dashboard-card space-y-1 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
    </div>
  );
}

function CapacityPanel({
  workCentreId,
  workCentreName,
  date,
  cell,
  onClose,
}: {
  workCentreId: number;
  workCentreName: string;
  date: string;
  cell?: CapacityCell;
  onClose: () => void;
}) {
  const bookings = useQuery({
    queryKey: ["capacity", "bookings", workCentreId, date],
    queryFn: () => capacityApi.bookings(workCentreId, date),
  });
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }} title={`${workCentreName} · ${date}`} className="sm:max-w-lg">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-muted-foreground">Available</p>
            <p>{cell ? `${(Number(cell.available_minutes) / 60).toFixed(1)}h` : "—"}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Booked</p>
            <p>{cell ? `${(Number(cell.booked_minutes) / 60).toFixed(1)}h` : "—"}</p>
          </div>
        </div>
        <div>
          <p className="mb-2 text-xs font-medium text-muted-foreground">Bookings</p>
          {bookings.isPending ? (
            <CardSkeleton />
          ) : bookings.isError ? (
            <DataState error onRetry={() => void bookings.refetch()} />
          ) : !bookings.data?.length ? (
            <DataState title="Nothing scheduled in this range." />
          ) : (
            <ul className="space-y-2">
              {bookings.data.map((b: CapacityBooking, i: number) => (
                <li key={`${b.workOrderId}-${b.sequence}-${i}`} className="rounded-lg border border-border p-3 text-sm">
                  <a href={`#production/work-orders/${b.workOrderId}`} className="font-medium text-primary underline-offset-4 hover:underline">
                    {b.workOrderNumber}
                  </a>
                  <p className="text-muted-foreground">{b.sequence}. {b.name} · {b.machine ? `machine ${b.machine}` : "no machine"} · qty {b.qty}</p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(b.planned_start).toLocaleString("en-AE", { timeZone: "Asia/Dubai" })} → {new Date(b.planned_end).toLocaleString("en-AE", { timeZone: "Asia/Dubai" })}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Sheet>
  );
}
