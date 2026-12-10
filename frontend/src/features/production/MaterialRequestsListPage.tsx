import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { StatusBadge } from "../../components/sales/ui";
import { itemApi } from "../../api/items";
import { masterApi } from "../../api/masters";
import { materialRequestApi } from "./api/materialRequests";
import { workOrderApi } from "./api/workOrders";
import { MR_STATUS_TONE } from "./MaterialRequestPanel";
import { go, replaceQuery, useHashRoute } from "../../lib/route";
import { useMockProduction } from "./api/engineering";
import type { MaterialRequest, MaterialRequestStatus } from "./types";
import type { Paginated } from "../../api/http";

const STATUS_TABS: { value: MaterialRequestStatus | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "DRAFT", label: "Draft" },
  { value: "SUBMITTED", label: "Submitted" },
  { value: "PARTIALLY_RESERVED", label: "Partly reserved" },
  { value: "RESERVED", label: "Reserved" },
  { value: "PARTIALLY_ISSUED", label: "Partly issued" },
  { value: "ISSUED", label: "Issued" },
  { value: "CLOSED", label: "Closed" },
  { value: "CANCELLED", label: "Cancelled" },
];
const PAGE_SIZE = 20;

function useReferences() {
  return useQuery({
    queryKey: ["material-requests", "references"],
    queryFn: async () => {
      const [items, uoms, workOrders] = await Promise.all([
        itemApi.list(),
        masterApi.list("uoms"),
        workOrderApi.list({ page_size: 500 }),
      ]);
      return { items, uoms, workOrdersById: new Map(workOrders.results.map((wo) => [wo.id, wo])) };
    },
  });
}

export function MaterialRequestsListPage() {
  const { query } = useHashRoute();
  const refs = useReferences();
  const status = query.get("status") ?? "";
  const workOrder = query.get("work_order") ?? "";
  const search = query.get("q") ?? "";
  const item = query.get("item") ?? "";
  const hasShortage = query.get("shortage") === "true";
  const from = query.get("from") ?? "";
  const to = query.get("to") ?? "";
  const page = Number(query.get("page") ?? "1") || 1;

  // The backend's MaterialRequestViewSet only filters by status/work_order and searches
  // `number` (see materials_serializers.py / views.py) — no item, date range or shortage
  // filter exists server-side. Same bounded client-side-filter tradeoff already used on the
  // Work Orders and Requests lists. TODO: ask backend for real filters once this grows.
  const list = useQuery({
    queryKey: ["material-requests", "list", { status, workOrder, search, item, hasShortage, from, to, page }],
    queryFn: (): Promise<Paginated<MaterialRequest>> =>
      materialRequestApi.list({
        status: status || undefined,
        work_order: workOrder ? Number(workOrder) : undefined,
        search: search || undefined,
        item: item ? Number(item) : undefined,
        hasShortage: hasShortage || undefined,
        page,
        page_size: PAGE_SIZE,
      }),
  });

  const rows = list.data?.results ?? [];
  const sorted = [...rows]
    .filter((mr) => {
      if (!from && !to) return true;
      const wo = refs.data?.workOrdersById.get(mr.work_order);
      const created = wo?.created_at ?? null;
      if (from && created && created < from) return false;
      if (to && created && created > `${to}T23:59:59`) return false;
      return true;
    })
    .sort((a, b) => {
      const aShort = a.lines.some((l) => Number(l.shortage_base) > 0) ? 1 : 0;
      const bShort = b.lines.some((l) => Number(l.shortage_base) > 0) ? 1 : 0;
      return bShort - aShort;
    });
  const count = list.data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const itemLabel = (id: number) => refs.data?.items.find((i) => i.id === id)?.code ?? `Item ${id}`;
  const workOrderOf = (mr: MaterialRequest) => refs.data?.workOrdersById.get(mr.work_order);

  return (
    <section className="dashboard-card min-w-0 space-y-4 p-4 sm:p-6">
      <div>
        <h2 className="text-lg font-semibold">Material Requests</h2>
        <p className="text-sm text-muted-foreground">What each work order needs, what's reserved and issued, and where shortages stand.</p>
      </div>
      {useMockProduction && <p className="text-xs text-muted-foreground">Demo records · stock figures are simplified without the backend</p>}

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
          aria-label="Search by MR number"
          placeholder="Search MR number…"
          value={search}
          onChange={(e) => replaceQuery({ q: e.target.value || undefined, page: undefined })}
        />
        <select className="q-input !w-auto min-w-[10rem]" aria-label="Item" value={item} onChange={(e) => replaceQuery({ item: e.target.value || undefined, page: undefined })}>
          <option value="">All items</option>
          {refs.data?.items.filter((i) => i.is_active).map((i) => (
            <option key={i.id} value={i.id}>{i.code} · {i.name}</option>
          ))}
        </select>
        <label className="text-sm">From
          <input type="date" className="q-input !w-auto mt-1" value={from} onChange={(e) => replaceQuery({ from: e.target.value || undefined, page: undefined })} />
        </label>
        <label className="text-sm">To
          <input type="date" className="q-input !w-auto mt-1" value={to} onChange={(e) => replaceQuery({ to: e.target.value || undefined, page: undefined })} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={hasShortage} onChange={(e) => replaceQuery({ shortage: e.target.checked ? "true" : undefined, page: undefined })} />
          Has shortage
        </label>
      </div>

      {list.isPending ? (
        <CardSkeleton />
      ) : list.isError ? (
        <DataState error onRetry={() => void list.refetch()} />
      ) : !sorted.length ? (
        <DataState title="No material requests match these filters." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="p-3">MR number</th>
                <th className="p-3">Work order</th>
                <th className="p-3">Item</th>
                <th className="p-3">Lines</th>
                <th className="p-3">Reserved %</th>
                <th className="p-3">Issued %</th>
                <th className="p-3">Shortage</th>
                <th className="p-3">Status</th>
                <th className="p-3">Created</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((mr) => {
                const wo = workOrderOf(mr);
                const totalRequired = mr.lines.reduce((s, l) => s + Number(l.required_base), 0);
                const totalReserved = mr.lines.reduce((s, l) => s + Number(l.reserved_base), 0);
                const totalIssued = mr.lines.reduce((s, l) => s + Number(l.issued_base), 0);
                const reservedPct = totalRequired > 0 ? Math.round((totalReserved / totalRequired) * 100) : 0;
                const issuedPct = totalRequired > 0 ? Math.round((totalIssued / totalRequired) * 100) : 0;
                const shortCount = mr.lines.filter((l) => Number(l.shortage_base) > 0).length;
                return (
                  <tr key={mr.id} className="cursor-pointer border-b border-border hover:bg-muted/50" onClick={() => go(`production/material-requests/${mr.id}`)}>
                    <td className="p-3 font-medium">{mr.number}</td>
                    <td className="p-3">
                      <a href={`#production/work-orders/${mr.work_order}`} className="text-primary underline-offset-4 hover:underline" onClick={(e) => e.stopPropagation()}>
                        {wo?.number ?? `#${mr.work_order}`}
                      </a>
                    </td>
                    <td className="p-3">{wo ? itemLabel(wo.item) : "—"}</td>
                    <td className="p-3">{mr.lines.length}</td>
                    <td className="p-3">{reservedPct}%</td>
                    <td className="p-3">{issuedPct}%</td>
                    <td className="p-3">
                      {shortCount > 0 ? (
                        <span className="inline-flex items-center gap-1 font-medium text-red-700">
                          <AlertTriangle size={14} /> {shortCount}
                        </span>
                      ) : "—"}
                    </td>
                    <td className="p-3"><StatusBadge label={mr.status.replace(/_/g, " ")} tone={MR_STATUS_TONE[mr.status] ?? "muted"} /></td>
                    <td className="p-3">{wo?.created_at ? new Date(wo.created_at).toLocaleDateString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}</td>
                  </tr>
                );
              })}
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
