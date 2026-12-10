import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, LayoutGrid, Table as TableIcon } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { StatusBadge, type BadgeTone } from "../../components/sales/ui";
import { Tip } from "../../components/ui/tooltip";
import { itemApi } from "../../api/items";
import { masterApi } from "../../api/masters";
import { engineeringApi, useMockProduction } from "./api/engineering";
import { jobCardApi } from "./api/jobCards";
import { workOrderApi } from "./api/workOrders";
import { go, replaceQuery, useHashRoute } from "../../lib/route";
import { useNow } from "./hooks";
import type { JobCard, ProdWorkOrder, WorkOrderOperationRow } from "./types";

export const JC_STATUS_TONE: Record<string, BadgeTone> = {
  PENDING: "muted", READY: "blue", RUNNING: "green", PAUSED: "amber", DONE: "outline", CANCELLED: "red",
};

const BOARD_COLUMNS = ["READY", "RUNNING", "PAUSED", "DONE_TODAY"] as const;
const BOARD_LABELS: Record<string, string> = { READY: "Ready", RUNNING: "Running", PAUSED: "Paused", DONE_TODAY: "Done (today)" };

function todayDubai(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" }); // yyyy-mm-dd
}

function resolveOperation(wo: ProdWorkOrder | undefined, card: JobCard): WorkOrderOperationRow | undefined {
  return wo?.operations.find((op) => Number((op as { id?: number }).id) === card.operation);
}

function useReferences() {
  return useQuery({
    queryKey: ["job-cards", "references"],
    queryFn: async () => {
      const [items, uoms, workCentres, machines, operators, shifts, workOrders] = await Promise.all([
        itemApi.list(),
        masterApi.list("uoms"),
        engineeringApi.list("work-centres"),
        engineeringApi.list("machines"),
        engineeringApi.list("operators"),
        engineeringApi.list("shifts"),
        workOrderApi.list({ page_size: 500 }),
      ]);
      return {
        items, uoms, workCentres, machines, operators, shifts,
        workOrdersById: new Map(workOrders.results.map((wo) => [wo.id, wo])),
      };
    },
  });
}

export function JobCardsPage() {
  const { query } = useHashRoute();
  const refs = useReferences();
  const now = useNow(5_000);
  const view = (query.get("view") ?? "board") as "board" | "table";
  const workCentre = query.get("work_centre") ?? "";
  const machine = query.get("machine") ?? "";
  const operator = query.get("operator") ?? "";
  const shift = query.get("shift") ?? "";
  const date = query.get("date") ?? "";
  const workOrder = query.get("work_order") ?? "";
  const search = query.get("q") ?? "";

  // JobCardViewSet.filterset_fields only covers status/work_order/machine (views.py) — operator,
  // shift, work centre and date filters run client-side over a bounded (≤500) scan, same tradeoff
  // as the other list pages this session. TODO: ask backend for real filters at scale.
  const list = useQuery({
    queryKey: ["job-cards", "list", { machine, workOrder, search }],
    queryFn: async () => {
      const matches: JobCard[] = [];
      for (let page = 1; matches.length < 500; page += 1) {
        const batch = await jobCardApi.list({
          machine: machine ? Number(machine) : undefined,
          work_order: workOrder ? Number(workOrder) : undefined,
          search: search || undefined,
          page,
          page_size: 100,
        });
        matches.push(...batch.results);
        if (!batch.next) break;
      }
      return matches;
    },
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const rows = list.data ?? [];
  const filtered = useMemo(() => {
    return rows.filter((card) => {
      const wo = refs.data?.workOrdersById.get(card.work_order);
      const op = resolveOperation(wo, card);
      if (workCentre && String(op?.work_centre ?? "") !== workCentre) return false;
      if (operator && !card.operators.includes(Number(operator))) return false;
      if (shift && String(card.shift ?? "") !== shift) return false;
      if (date) {
        const day = card.planned_start ? new Date(card.planned_start).toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" }) : null;
        if (day !== date) return false;
      }
      return true;
    });
  }, [rows, refs.data, workCentre, operator, shift, date]);

  const itemLabel = (id: number) => refs.data?.items.find((i) => i.id === id)?.code ?? `Item ${id}`;
  const workOrderOf = (card: JobCard) => refs.data?.workOrdersById.get(card.work_order);
  const machineName = (id: number | null) => (id ? refs.data?.machines.find((m) => m.id === id)?.name ?? `#${id}` : "—");
  const isLate = (card: JobCard) => Boolean(card.planned_end) && new Date(card.planned_end!).getTime() < now && !["DONE", "CANCELLED"].includes(card.status);
  const machineBreakdown = (card: JobCard) => {
    const m = refs.data?.machines.find((x) => x.id === card.machine);
    return m?.status === "BREAKDOWN";
  };

  const today = todayDubai();
  const columnFor = (card: JobCard): string | null => {
    if (card.status === "DONE") {
      const day = card.actual_end ? new Date(card.actual_end).toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" }) : null;
      return day === today ? "DONE_TODAY" : null;
    }
    return ["READY", "RUNNING", "PAUSED"].includes(card.status) ? card.status : null;
  };

  return (
    <section className="dashboard-card min-w-0 space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Job Cards</h2>
          <p className="text-sm text-muted-foreground">Every operation running on the floor — assign, run and record output.</p>
        </div>
        <div className="flex gap-2" role="tablist" aria-label="View">
          <Button size="sm" variant={view === "board" ? "default" : "outline"} onClick={() => replaceQuery({ view: undefined })}>
            <LayoutGrid size={14} className="mr-1" /> Board
          </Button>
          <Button size="sm" variant={view === "table" ? "default" : "outline"} onClick={() => replaceQuery({ view: "table" })}>
            <TableIcon size={14} className="mr-1" /> Table
          </Button>
        </div>
      </div>
      {useMockProduction && (
        <p className="text-xs text-muted-foreground">
          Demo records · mock work orders have no operations, so no job cards appear until the backend is connected
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <input className="q-input min-w-0 flex-1" aria-label="Search by number" placeholder="Search JC number…" value={search} onChange={(e) => replaceQuery({ q: e.target.value || undefined })} />
        <select className="q-input !w-auto min-w-[10rem]" aria-label="Work centre" value={workCentre} onChange={(e) => replaceQuery({ work_centre: e.target.value || undefined })}>
          <option value="">All work centres</option>
          {refs.data?.workCentres.filter((w) => w.is_active).map((w) => <option key={w.id} value={w.id}>{w.code ?? ""} · {w.name ?? ""}</option>)}
        </select>
        <select className="q-input !w-auto min-w-[9rem]" aria-label="Machine" value={machine} onChange={(e) => replaceQuery({ machine: e.target.value || undefined })}>
          <option value="">All machines</option>
          {refs.data?.machines.filter((m) => m.is_active).map((m) => <option key={m.id} value={m.id}>{m.code ?? ""} · {m.name ?? ""}</option>)}
        </select>
        <select className="q-input !w-auto min-w-[9rem]" aria-label="Operator" value={operator} onChange={(e) => replaceQuery({ operator: e.target.value || undefined })}>
          <option value="">All operators</option>
          {refs.data?.operators.filter((o) => o.is_active).map((o) => <option key={o.id} value={o.id}>{(o.employee_code as string) ?? o.id} · {(o.full_name as string) ?? ""}</option>)}
        </select>
        <select className="q-input !w-auto min-w-[8rem]" aria-label="Shift" value={shift} onChange={(e) => replaceQuery({ shift: e.target.value || undefined })}>
          <option value="">All shifts</option>
          {refs.data?.shifts.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.code ?? ""} · {s.name ?? ""}</option>)}
        </select>
        <select className="q-input !w-auto min-w-[9rem]" aria-label="Work order" value={workOrder} onChange={(e) => replaceQuery({ work_order: e.target.value || undefined })}>
          <option value="">All work orders</option>
          {[...(refs.data?.workOrdersById.values() ?? [])].map((wo) => <option key={wo.id} value={wo.id}>{wo.number}</option>)}
        </select>
        <label className="text-sm">Date
          <input type="date" className="q-input !w-auto mt-1" value={date} onChange={(e) => replaceQuery({ date: e.target.value || undefined })} />
        </label>
      </div>

      {list.isPending ? (
        <CardSkeleton />
      ) : list.isError ? (
        <DataState error onRetry={() => void list.refetch()} />
      ) : !filtered.length ? (
        <DataState title="No job cards match these filters." />
      ) : view === "board" ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {BOARD_COLUMNS.map((col) => {
            const cards = filtered.filter((c) => columnFor(c) === col);
            return (
              <div key={col} className="space-y-2">
                <h3 className="text-sm font-semibold text-muted-foreground">{BOARD_LABELS[col]} ({cards.length})</h3>
                <div className="space-y-2">
                  {cards.map((card) => {
                    const wo = workOrderOf(card);
                    const op = resolveOperation(wo, card);
                    const good = 0; // Output history isn't embedded in the list response; the detail page shows the real total.
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => go(`production/job-cards/${card.id}`)}
                        className="w-full rounded-lg border border-border p-3 text-left text-sm hover:bg-muted/50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">
                            {card.number}
                            {card.is_rework && <span className="ml-2 rounded bg-purple-100 px-1.5 py-0.5 text-xs font-semibold text-purple-800">Rework</span>}
                          </span>
                          {(isLate(card) || machineBreakdown(card)) && (
                            <Tip label={machineBreakdown(card) ? "Machine in breakdown" : "Running late"}>
                              <AlertTriangle size={14} className="text-accent" />
                            </Tip>
                          )}
                        </div>
                        <p className="text-muted-foreground">{wo?.number ?? `WO #${card.work_order}`} · {wo ? itemLabel(wo.item) : ""}</p>
                        <p className="text-muted-foreground">Op {op?.sequence ?? "—"} {op?.name ?? ""}</p>
                        <p className="text-muted-foreground">{machineName(card.machine)}</p>
                        <p className="text-xs">{good}/{card.planned_qty_base} planned</p>
                        {card.status === "RUNNING" && card.actual_start && (
                          <p className="text-xs font-medium text-primary">{formatElapsed(now - new Date(card.actual_start).getTime())}</p>
                        )}
                      </button>
                    );
                  })}
                  {!cards.length && <p className="text-xs text-muted-foreground">Nothing here.</p>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="p-2">Number</th>
                <th className="p-2">Work order</th>
                <th className="p-2">Operation</th>
                <th className="p-2">Machine</th>
                <th className="p-2">Planned start → end</th>
                <th className="p-2">Status</th>
                <th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {[...filtered].sort((a, b) => (a.planned_start ?? "").localeCompare(b.planned_start ?? "")).map((card) => {
                const wo = workOrderOf(card);
                const op = resolveOperation(wo, card);
                return (
                  <tr key={card.id} className="cursor-pointer border-b border-border hover:bg-muted/50" onClick={() => go(`production/job-cards/${card.id}`)}>
                    <td className="p-2 font-medium">
                      {card.number}
                      {card.is_rework && <span className="ml-2 rounded bg-purple-100 px-1.5 py-0.5 text-xs font-semibold text-purple-800">Rework</span>}
                    </td>
                    <td className="p-2">{wo?.number ?? `#${card.work_order}`}</td>
                    <td className="p-2">{op?.sequence ?? "—"} {op?.name ?? ""}</td>
                    <td className="p-2">{machineName(card.machine)}</td>
                    <td className="p-2">
                      {card.planned_start ? new Date(card.planned_start).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}
                      {" → "}
                      {card.planned_end ? new Date(card.planned_end).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}
                    </td>
                    <td className="p-2"><StatusBadge label={card.status} tone={JC_STATUS_TONE[card.status] ?? "muted"} /></td>
                    <td className="p-2">
                      {(isLate(card) || machineBreakdown(card)) && (
                        <Tip label={machineBreakdown(card) ? "Machine in breakdown" : "Running late"}>
                          <AlertTriangle size={16} className="text-accent" />
                        </Tip>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
