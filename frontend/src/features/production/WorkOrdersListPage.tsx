import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { StatusBadge, type BadgeTone } from "../../components/sales/ui";
import { Tip } from "../../components/ui/tooltip";
import { itemApi } from "../../api/items";
import { masterApi } from "../../api/masters";
import { workOrderApi } from "./api/workOrders";
import { requestApi } from "./api/requests";
import { engineeringApi, useMockProduction } from "./api/engineering";
import { go, replaceQuery, useHashRoute } from "../../lib/route";
import type { ProdWorkOrder, WorkOrderStatus } from "./types";
import type { Paginated } from "../../api/http";

const STATUS_TABS: { value: WorkOrderStatus | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "DRAFT", label: "Draft" },
  { value: "PLANNED", label: "Planned" },
  { value: "RELEASED", label: "Released" },
  { value: "IN_PROGRESS", label: "In progress" },
  { value: "ON_HOLD", label: "On hold" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CLOSED", label: "Closed" },
  { value: "CANCELLED", label: "Cancelled" },
];
export const WO_STATUS_TONE: Record<WorkOrderStatus, BadgeTone> = {
  DRAFT: "muted", PLANNED: "blue", RELEASED: "outline", IN_PROGRESS: "purple",
  ON_HOLD: "amber", COMPLETED: "green", CLOSED: "muted", CANCELLED: "red",
};
const PAGE_SIZE = 20;

function useReferences() {
  return useQuery({
    queryKey: ["work-orders", "references"],
    queryFn: async () => {
      const [items, uoms, workCentres, requests] = await Promise.all([
        itemApi.list(),
        masterApi.list("uoms"),
        engineeringApi.list("work-centres"),
        requestApi.list({ page_size: 500 }),
      ]);
      return { items, uoms, workCentres, requestsById: new Map(requests.results.map((r) => [r.id, r.number])) };
    },
  });
}

export function WorkOrdersListPage() {
  const { query } = useHashRoute();
  const refs = useReferences();
  const status = query.get("status") ?? "";
  const item = query.get("item") ?? "";
  const workCentre = query.get("work_centre") ?? "";
  const search = query.get("q") ?? "";
  const from = query.get("from") ?? "";
  const to = query.get("to") ?? "";
  const atRiskOnly = query.get("at_risk") === "true";
  const page = Number(query.get("page") ?? "1") || 1;

  // The work-order API has no `operations__work_centre` filter (filterset_fields only
  // covers status/item/priority/production_request/planned_start — see views.py), so a
  // work-centre filter can't be pushed to the server. When it's set we fetch a bounded
  // batch matching every other filter, filter by work centre client-side, and paginate
  // that filtered set ourselves. TODO: ask Shri/backend for a real `work_centre` filter.
  const list = useQuery({
    queryKey: ["work-orders", "list", { status, item, workCentre, search, from, to, atRiskOnly, page }],
    queryFn: async (): Promise<Paginated<ProdWorkOrder>> => {
      const baseParams = {
        status: status || undefined,
        item: item ? Number(item) : undefined,
        search: search || undefined,
        planned_start__gte: from || undefined,
        planned_start__lte: to || undefined,
        at_risk: atRiskOnly ? true : undefined,
        ordering: "planned_start",
      };
      if (!workCentre) return workOrderApi.list({ ...baseParams, page, page_size: PAGE_SIZE });
      const centreId = Number(workCentre);
      const matches: ProdWorkOrder[] = [];
      for (let p = 1; matches.length < 500; p += 1) {
        const batch = await workOrderApi.list({ ...baseParams, page: p, page_size: 100 });
        matches.push(...batch.results);
        if (!batch.next) break;
      }
      const filtered = matches.filter((wo) => wo.operations.some((op) => op.work_centre === centreId));
      const start = (page - 1) * PAGE_SIZE;
      return {
        count: filtered.length,
        next: start + PAGE_SIZE < filtered.length ? "x" : null,
        previous: page > 1 ? "x" : null,
        results: filtered.slice(start, start + PAGE_SIZE),
      };
    },
  });

  const rows = list.data?.results ?? [];
  // Backend can't order by at_risk across pages (it's computed, not a column); within
  // the fetched page we put at-risk rows first, same tradeoff as the Requests list.
  const sorted = [...rows].sort((a, b) => Number(b.at_risk) - Number(a.at_risk));
  const count = list.data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const itemLabel = (id: number) => refs.data?.items.find((i) => i.id === id)?.code ?? `Item ${id}`;
  const uomCode = (id: number) => refs.data?.uoms.find((u) => u.id === id)?.code ?? "";
  const requestNumber = (id: number) => refs.data?.requestsById.get(id) ?? `#${id}`;

  return (
    <section className="dashboard-card min-w-0 space-y-4 p-4 sm:p-6">
      <div>
        <h2 className="text-lg font-semibold">Work Orders</h2>
        <p className="text-sm text-muted-foreground">Planned production runs, their schedule and progress toward acceptance.</p>
      </div>
      {useMockProduction && <p className="text-xs text-muted-foreground">Demo records · scheduling is simplified without the backend</p>}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Status">
        {STATUS_TABS.map((tab) => (
          <Button
            key={tab.value || "all"}
            size="sm"
            variant={status === tab.value ? "default" : "outline"}
            role="tab"
            aria-selected={status === tab.value}
            onClick={() => replaceQuery({ status: tab.value || undefined, page: undefined })}
          >
            {tab.label}
          </Button>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <input
          className="q-input min-w-0 flex-1"
          aria-label="Search by number"
          placeholder="Search number…"
          value={search}
          onChange={(e) => replaceQuery({ q: e.target.value || undefined, page: undefined })}
        />
        <select className="q-input !w-auto min-w-[10rem]" aria-label="Item" value={item} onChange={(e) => replaceQuery({ item: e.target.value || undefined, page: undefined })}>
          <option value="">All items</option>
          {refs.data?.items.filter((i) => i.is_active).map((i) => (
            <option key={i.id} value={i.id}>{i.code} · {i.name}</option>
          ))}
        </select>
        <select className="q-input !w-auto min-w-[10rem]" aria-label="Work centre" value={workCentre} onChange={(e) => replaceQuery({ work_centre: e.target.value || undefined, page: undefined })}>
          <option value="">All work centres</option>
          {refs.data?.workCentres.filter((w) => w.is_active).map((w) => (
            <option key={w.id} value={w.id}>{w.code ?? ""} · {w.name ?? ""}</option>
          ))}
        </select>
        <label className="text-sm">Planned from
          <input type="date" className="q-input !w-auto mt-1" value={from} onChange={(e) => replaceQuery({ from: e.target.value || undefined, page: undefined })} />
        </label>
        <label className="text-sm">Planned to
          <input type="date" className="q-input !w-auto mt-1" value={to} onChange={(e) => replaceQuery({ to: e.target.value || undefined, page: undefined })} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={atRiskOnly} onChange={(e) => replaceQuery({ at_risk: e.target.checked ? "true" : undefined, page: undefined })} />
          At risk only
        </label>
      </div>

      {list.isPending ? (
        <CardSkeleton />
      ) : list.isError ? (
        <DataState error onRetry={() => void list.refetch()} />
      ) : !sorted.length ? (
        <DataState title="No work orders match these filters." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="p-3">Number</th>
                <th className="p-3">Request</th>
                <th className="p-3">Item</th>
                <th className="p-3">Qty</th>
                <th className="p-3">Progress</th>
                <th className="p-3">Planned start → end</th>
                <th className="p-3">Status</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {sorted.map((row) => (
                <tr
                  key={row.id}
                  className="cursor-pointer border-b border-border hover:bg-muted/50"
                  onClick={() => go(`production/work-orders/${row.id}`)}
                >
                  <td className="p-3 font-medium">{row.number}</td>
                  <td className="p-3">
                    <a
                      href={`#production/requests/${row.production_request}`}
                      className="text-primary underline-offset-4 hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {requestNumber(row.production_request)}
                    </a>
                  </td>
                  <td className="p-3">{itemLabel(row.item)}</td>
                  <td className="p-3">{row.qty} {uomCode(row.uom)}</td>
                  <td className="p-3">
                    <WorkOrderProgress good={Number(row.qty_good_base)} accepted={Number(row.qty_accepted_base)} qty={Number(row.qty_base)} />
                  </td>
                  <td className="p-3">
                    {row.planned_start ? new Date(row.planned_start).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}
                    {" → "}
                    {row.planned_end ? new Date(row.planned_end).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}
                  </td>
                  <td className="p-3"><StatusBadge label={row.status.replace("_", " ")} tone={WO_STATUS_TONE[row.status]} /></td>
                  <td className="p-3">
                    {row.at_risk && (
                      <Tip label={row.at_risk_reasons.join("; ") || "At risk"}>
                        <AlertTriangle size={16} className="text-accent" aria-label="At risk" />
                      </Tip>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages > 1 && (
            <div className="mt-3 flex items-center justify-end gap-2 text-sm">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => replaceQuery({ page: page - 1 })}>Previous</Button>
              <span>Page {page} / {pages}</span>
              <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => replaceQuery({ page: page + 1 })}>Next</Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function WorkOrderProgress({ qty, good, accepted }: { qty: number; good: number; accepted: number }) {
  const pct = (v: number) => (qty > 0 ? Math.min(100, (v / qty) * 100) : 0);
  return (
    <div className="w-32 space-y-1" aria-label={`Good ${good}, accepted ${accepted} of ${qty}`}>
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-muted">
        <span className="absolute inset-y-0 left-0 rounded-full bg-primary/40" style={{ width: `${pct(good)}%` }} />
        <span className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${pct(accepted)}%` }} />
      </div>
      <span className="text-[11px] text-muted-foreground">{accepted}/{good}/{qty}</span>
    </div>
  );
}
