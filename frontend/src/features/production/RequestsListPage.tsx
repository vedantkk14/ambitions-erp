import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Plus } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { StatusBadge, type BadgeTone } from "../../components/sales/ui";
import { Tip } from "../../components/ui/tooltip";
import { itemApi } from "../../api/items";
import { masterApi } from "../../api/masters";
import { useProductionPermissions } from "./useProductionPermissions";
import { requestApi } from "./api/requests";
import { useMockProduction } from "./api/engineering";
import { go, replaceQuery, useHashRoute } from "../../lib/route";
import { NewRequestDrawer } from "./RequestDialogs";
import type { RequestPriority, RequestStatus } from "./types";

const STATUS_TABS: { value: RequestStatus | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "NEW", label: "New" },
  { value: "PLANNED", label: "Planned" },
  { value: "IN_PROGRESS", label: "In progress" },
  { value: "ON_HOLD", label: "On hold" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELLED", label: "Cancelled" },
];
const STATUS_TONE: Record<RequestStatus, BadgeTone> = {
  NEW: "muted", PLANNED: "blue", IN_PROGRESS: "purple", ON_HOLD: "amber",
  COMPLETED: "green", CANCELLED: "red", SHORT_CLOSED: "outline",
};
const PRIORITY_TONE: Record<RequestPriority, BadgeTone> = { LOW: "muted", NORMAL: "outline", HIGH: "amber", URGENT: "red" };
const PAGE_SIZE = 20;

function useReferences() {
  return useQuery({
    queryKey: ["production-requests", "references"],
    queryFn: async () => {
      const [items, uoms] = await Promise.all([itemApi.list(), masterApi.list("uoms")]);
      return { items, uoms };
    },
  });
}

export function RequestsListPage() {
  const { can } = useProductionPermissions();
  const { query } = useHashRoute();
  const refs = useReferences();
  const [newOpen, setNewOpen] = useState(false);
  const status = query.get("status") ?? "";
  const sourceType = query.get("source_type") ?? "";
  const item = query.get("item") ?? "";
  const priority = query.get("priority") ?? "";
  const search = query.get("q") ?? "";
  const from = query.get("from") ?? "";
  const to = query.get("to") ?? "";
  const atRiskOnly = query.get("at_risk") === "true";
  const page = Number(query.get("page") ?? "1") || 1;

  const list = useQuery({
    queryKey: ["production-requests", "list", { status, sourceType, item, priority, search, from, to, atRiskOnly, page }],
    queryFn: () =>
      requestApi.list({
        status: status || undefined,
        source_type: sourceType || undefined,
        item: item ? Number(item) : undefined,
        priority: priority || undefined,
        search: search || undefined,
        required_by__gte: from || undefined,
        required_by__lte: to || undefined,
        at_risk: atRiskOnly ? true : undefined,
        ordering: "required_by",
        page,
        page_size: PAGE_SIZE,
      }),
  });

  const rows = list.data?.results ?? [];
  const count = list.data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const itemLabel = (id: number) => refs.data?.items.find((i) => i.id === id)?.code ?? `Item ${id}`;
  const uomCode = (id: number) => refs.data?.uoms.find((u) => u.id === id)?.code ?? "";

  return (
    <section className="dashboard-card min-w-0 space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Production Requests</h2>
          <p className="text-sm text-muted-foreground">Demand for manufactured items — from sales orders or raised to stock.</p>
        </div>
        {can("production_request.create") && (
          <Button onClick={() => setNewOpen(true)}>
            <Plus size={14} /> New MTS request
          </Button>
        )}
      </div>
      {useMockProduction && <p className="text-xs text-muted-foreground">Demo records · planning/scheduling are simplified without the backend</p>}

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
          aria-label="Search by number or item"
          placeholder="Search number or item…"
          value={search}
          onChange={(e) => replaceQuery({ q: e.target.value || undefined, page: undefined })}
        />
        <select className="q-input !w-auto min-w-[10rem]" aria-label="Source" value={sourceType} onChange={(e) => replaceQuery({ source_type: e.target.value || undefined, page: undefined })}>
          <option value="">All sources</option>
          <option value="SO">Sales order</option>
          <option value="MTS">Make to stock</option>
        </select>
        <select className="q-input !w-auto min-w-[10rem]" aria-label="Item" value={item} onChange={(e) => replaceQuery({ item: e.target.value || undefined, page: undefined })}>
          <option value="">All items</option>
          {refs.data?.items.filter((i) => i.is_active).map((i) => (
            <option key={i.id} value={i.id}>{i.code} · {i.name}</option>
          ))}
        </select>
        <select className="q-input !w-auto min-w-[9rem]" aria-label="Priority" value={priority} onChange={(e) => replaceQuery({ priority: e.target.value || undefined, page: undefined })}>
          <option value="">All priorities</option>
          {(["LOW", "NORMAL", "HIGH", "URGENT"] as const).map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <label className="text-sm">Required from
          <input type="date" className="q-input !w-auto mt-1" value={from} onChange={(e) => replaceQuery({ from: e.target.value || undefined, page: undefined })} />
        </label>
        <label className="text-sm">Required to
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
      ) : !rows.length ? (
        <DataState title="No requests match. Create an MTS request to get started." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="p-3">Number</th>
                <th className="p-3">Source</th>
                <th className="p-3">Item</th>
                <th className="p-3">Qty</th>
                <th className="p-3">Progress</th>
                <th className="p-3">Required by</th>
                <th className="p-3">Priority</th>
                <th className="p-3">Status</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className="cursor-pointer border-b border-border hover:bg-muted/50"
                  onClick={() => go(`production/requests/${row.id}`)}
                >
                  <td className="p-3 font-medium">
                    {row.number}
                    {row.needs_engineering && <span className="status-badge muted ml-2 text-[10px]">Needs engineering</span>}
                  </td>
                  <td className="p-3">
                    {row.source_type === "MTS" ? "MTS" : (
                      <a href={`#crm/orders/${row.source_id}`} className="text-primary underline-offset-4 hover:underline" onClick={(e) => e.stopPropagation()}>
                        SO #{row.source_id}
                      </a>
                    )}
                  </td>
                  <td className="p-3">{itemLabel(row.item)}</td>
                  <td className="p-3">{row.qty} {uomCode(row.uom)}</td>
                  <td className="p-3">
                    <RequestProgress planned={Number(row.qty_planned_base)} accepted={Number(row.qty_accepted_base)} requested={Number(row.qty_base)} />
                  </td>
                  <td className="p-3">{row.required_by}</td>
                  <td className="p-3"><StatusBadge label={row.priority} tone={PRIORITY_TONE[row.priority]} /></td>
                  <td className="p-3"><StatusBadge label={row.status.replace("_", " ")} tone={STATUS_TONE[row.status]} /></td>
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
      {newOpen && <NewRequestDrawer onClose={() => setNewOpen(false)} />}
    </section>
  );
}

function RequestProgress({ requested, planned, accepted }: { requested: number; planned: number; accepted: number }) {
  const pct = (v: number) => (requested > 0 ? Math.min(100, (v / requested) * 100) : 0);
  return (
    <div className="w-32 space-y-1" aria-label={`Planned ${planned} of ${requested}, accepted ${accepted}`}>
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-muted">
        <span className="absolute inset-y-0 left-0 rounded-full bg-primary/40" style={{ width: `${pct(planned)}%` }} />
        <span className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${pct(accepted)}%` }} />
      </div>
      <span className="text-[11px] text-muted-foreground">{accepted}/{planned}/{requested}</span>
    </div>
  );
}
