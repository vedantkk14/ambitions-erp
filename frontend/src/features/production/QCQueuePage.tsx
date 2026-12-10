import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Modal } from "../../components/ui/dialog";
import { StatusBadge, type BadgeTone } from "../../components/sales/ui";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { RequestErrorBanner } from "./RequestErrorBanner";
import { itemApi } from "../../api/items";
import { useMockProduction } from "./api/engineering";
import { jobCardApi, productionOutputApi } from "./api/jobCards";
import { workOrderApi } from "./api/workOrders";
import { requestApi } from "./api/requests";
import { qcApi } from "./api/qc";
import { useProductionPermissions } from "./useProductionPermissions";
import { replaceQuery, useHashRoute } from "../../lib/route";
import type { ProdWorkOrder, QCInspectionRow } from "./types";

type Tab = "pending" | "in_progress" | "completed" | "all";
const TABS: { value: Tab; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "in_progress", label: "In progress" },
  { value: "completed", label: "Completed" },
  { value: "all", label: "All" },
];

const INSPECTION_TONE: Record<string, BadgeTone> = { DRAFT: "amber", COMPLETED: "green", CANCELLED: "outline" };

function ageHours(at: string, now: number): number {
  return (now - new Date(at).getTime()) / 3_600_000;
}
function formatAge(hours: number): string {
  if (hours < 1) return "<1h";
  if (hours < 48) return `${Math.floor(hours)}h`;
  return `${Math.floor(hours / 24)}d`;
}

function useReferences() {
  return useQuery({
    queryKey: ["qc", "refs"],
    queryFn: async () => {
      const [items, workOrders, requests] = await Promise.all([
        itemApi.list(),
        workOrderApi.list({ page_size: 500 }),
        requestApi.list({ page_size: 500 }),
      ]);
      return {
        items,
        workOrders: workOrders.results,
        requestsById: new Map(requests.results.map((r) => [r.id, r] as const)),
      };
    },
  });
}

/** `pending_qc_qty` (selectors.py) has no API field — replicated exactly: good output summed at the
 * work order's LAST operation's job cards, minus qty_base of every non-cancelled QC inspection for
 * that work order. `qty_good_base` on WorkOrderSerializer is cumulative across ALL operations (confirmed
 * in services/output.py), so it is NOT a safe shortcut here for multi-operation routings. Bounded to
 * work orders in a status where output is possible (RELEASED/IN_PROGRESS/ON_HOLD); DRAFT/PLANNED have
 * no job cards yet, and CLOSED/CANCELLED are excluded per `pending_qc_qty`'s own early return. */
function usePendingQc(workOrders: ProdWorkOrder[]) {
  const candidates = useMemo(
    () => workOrders.filter((wo) => ["RELEASED", "IN_PROGRESS", "ON_HOLD", "COMPLETED"].includes(wo.status)),
    [workOrders],
  );
  return useQuery({
    queryKey: ["qc", "pending", candidates.map((w) => w.id)],
    enabled: candidates.length > 0,
    queryFn: async () => {
      const rows = await Promise.all(
        candidates.slice(0, 300).map(async (wo) => {
          const lastSequence = wo.operations.reduce((max, op) => Math.max(max, op.sequence), -Infinity);
          if (!Number.isFinite(lastSequence)) return { wo, pending: 0, waitingSince: null as string | null, openInspectionId: null as number | null };
          const lastOpId = wo.operations.find((op) => op.sequence === lastSequence)?.id as number | undefined;
          const [cards, inspections] = await Promise.all([
            jobCardApi.list({ work_order: wo.id, page_size: 100 }),
            qcApi.list({ work_order: wo.id, page_size: 100 }),
          ]);
          const lastOpCards = lastOpId !== undefined ? cards.results.filter((c) => c.operation === lastOpId) : [];
          const outputs = (await Promise.all(lastOpCards.map((c) => productionOutputApi.listForJobCard(c.id)))).flat();
          const produced = outputs.reduce((sum, o) => sum + Number(o.good_base), 0);
          const inspected = inspections.results
            .filter((i) => i.status !== "CANCELLED")
            .reduce((sum, i) => sum + Number(i.qty_base), 0);
          const pending = Math.max(0, produced - inspected);
          const waitingSince = outputs.length
            ? outputs.map((o) => o.at).sort()[0] ?? null
            : null;
          const openInspection = inspections.results.find((i) => i.status === "DRAFT") ?? null;
          return { wo, pending, waitingSince, openInspectionId: openInspection?.id ?? null };
        }),
      );
      return rows.filter((r) => r.pending > 1e-9);
    },
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

function useInspections(status?: string) {
  return useQuery({
    queryKey: ["qc", "inspections", status ?? "all"],
    queryFn: async () => {
      const rows: QCInspectionRow[] = [];
      for (let page = 1; rows.length < 1000; page += 1) {
        const batch = await qcApi.list({ status, page, page_size: 100 });
        rows.push(...batch.results);
        if (!batch.next) break;
      }
      return rows;
    },
  });
}

export function QCQueuePage() {
  const { query } = useHashRoute();
  const { can } = useProductionPermissions();
  const tab = (query.get("tab") ?? "pending") as Tab;
  const itemFilter = query.get("item") ?? "";
  const workOrderFilter = query.get("work_order") ?? "";
  const from = query.get("from") ?? "";
  const to = query.get("to") ?? "";
  const search = query.get("q") ?? "";
  const now = Date.now();
  const [starting, setStarting] = useState<{ wo: ProdWorkOrder; pending: number } | null>(null);

  const refs = useReferences();
  const pending = usePendingQc(refs.data?.workOrders ?? []);
  const draftInspections = useInspections("DRAFT");
  const completedInspections = useInspections("COMPLETED");
  const allInspections = useInspections();

  const itemLabel = (id: number | undefined) => (id ? refs.data?.items.find((i) => i.id === id)?.code ?? `Item ${id}` : "—");
  const woFor = (id: number) => refs.data?.workOrders.find((w) => w.id === id);

  const pendingRows = useMemo(() => {
    return (pending.data ?? []).filter((r) => {
      if (itemFilter && String(r.wo.item) !== itemFilter) return false;
      if (workOrderFilter && String(r.wo.id) !== workOrderFilter) return false;
      if (from && r.wo.planned_start && r.wo.planned_start < from) return false;
      if (to && r.wo.planned_start && r.wo.planned_start > `${to}T23:59:59`) return false;
      if (search) {
        const q = search.toLowerCase();
        const hay = `${r.wo.number} ${itemLabel(r.wo.item)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => {
      const reqA = refs.data?.requestsById.get(a.wo.production_request);
      const reqB = refs.data?.requestsById.get(b.wo.production_request);
      return (reqA?.required_by ?? "").localeCompare(reqB?.required_by ?? "") || (a.waitingSince ?? "").localeCompare(b.waitingSince ?? "");
    });
  }, [pending.data, refs.data, itemFilter, workOrderFilter, from, to, search]);

  const weekAgo = now - 7 * 24 * 3_600_000;
  const completedThisWeek = (completedInspections.data ?? []).filter((i) => i.at && new Date(i.at).getTime() >= weekAgo);
  const passRate = completedThisWeek.length
    ? (completedThisWeek.filter((i) => Number(i.accepted_base) > 0 && Number(i.rework_base) === 0 && Number(i.scrap_base) === 0).length / completedThisWeek.length) * 100
    : null;
  const pendingQtyTotal = pendingRows.reduce((sum, r) => sum + r.pending, 0);
  const oldestPendingAge = pendingRows.length
    ? Math.max(...pendingRows.filter((r) => r.waitingSince).map((r) => ageHours(r.waitingSince as string, now)))
    : 0;

  const openInspect = (row: { wo: ProdWorkOrder; pending: number; openInspectionId: number | null }) => {
    if (row.openInspectionId) {
      window.location.hash = `production/qc/${row.openInspectionId}`;
      return;
    }
    setStarting({ wo: row.wo, pending: row.pending });
  };

  const loading = refs.isPending || (refs.data && pending.isPending);

  return (
    <section className="dashboard-card min-w-0 space-y-4 p-4 sm:p-6">
      <div>
        <h2 className="text-lg font-semibold">QC Queue</h2>
        <p className="text-sm text-muted-foreground">Final inspection before finished output becomes sellable stock.</p>
      </div>
      {useMockProduction && <p className="text-xs text-muted-foreground">Demo records · no mock output exists yet, so this queue is empty without the backend</p>}

      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-border p-3">
          <p className="text-xs text-muted-foreground">Pending qty</p>
          <p className="text-lg font-semibold">{pendingQtyTotal.toFixed(2)}</p>
        </div>
        <div className="rounded-lg border border-border p-3">
          <p className="text-xs text-muted-foreground">Work orders waiting</p>
          <p className="text-lg font-semibold">{pendingRows.length}</p>
        </div>
        <div className="rounded-lg border border-border p-3">
          <p className="text-xs text-muted-foreground">Oldest waiting</p>
          <p className="text-lg font-semibold">{pendingRows.length ? formatAge(oldestPendingAge) : "—"}</p>
        </div>
        <div className="rounded-lg border border-border p-3">
          <p className="text-xs text-muted-foreground">Pass rate this week</p>
          <p className="text-lg font-semibold">{passRate === null ? "—" : `${passRate.toFixed(0)}%`}</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Status">
        {TABS.map((t) => (
          <Button key={t.value} size="sm" variant={tab === t.value ? "default" : "outline"} role="tab" aria-selected={tab === t.value} onClick={() => replaceQuery({ tab: t.value === "pending" ? undefined : t.value })}>
            {t.label}
          </Button>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <input className="q-input min-w-0 flex-1" aria-label="Search" placeholder="Search work order / item…" value={search} onChange={(e) => replaceQuery({ q: e.target.value || undefined })} />
        <select className="q-input !w-auto min-w-[10rem]" aria-label="Item" value={itemFilter} onChange={(e) => replaceQuery({ item: e.target.value || undefined })}>
          <option value="">All items</option>
          {refs.data?.items.filter((i) => i.is_active).map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}
        </select>
        <label className="text-sm">From
          <input type="date" className="q-input !w-auto mt-1" value={from} onChange={(e) => replaceQuery({ from: e.target.value || undefined })} />
        </label>
        <label className="text-sm">To
          <input type="date" className="q-input !w-auto mt-1" value={to} onChange={(e) => replaceQuery({ to: e.target.value || undefined })} />
        </label>
      </div>

      {tab === "pending" && (
        loading ? (
          <CardSkeleton />
        ) : pending.isError || refs.isError ? (
          <DataState error onRetry={() => { void pending.refetch(); void refs.refetch(); }} />
        ) : !pendingRows.length ? (
          <DataState title="Nothing pending final QC." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="p-2">Work order</th>
                  <th className="p-2">Item</th>
                  <th className="p-2">Qty pending</th>
                  <th className="p-2">Waiting since</th>
                  <th className="p-2">Source</th>
                  <th className="p-2">Required by</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {pendingRows.map((row) => {
                  const req = refs.data?.requestsById.get(row.wo.production_request);
                  const hours = row.waitingSince ? ageHours(row.waitingSince, now) : 0;
                  return (
                    <tr key={row.wo.id} className="border-b border-border">
                      <td className="p-2"><a href={`#production/work-orders/${row.wo.id}`} className="text-primary underline-offset-4 hover:underline">{row.wo.number}</a></td>
                      <td className="p-2">{itemLabel(row.wo.item)}</td>
                      <td className="p-2">{row.pending}</td>
                      <td className={hours > 24 ? "p-2 font-semibold text-red-700" : "p-2"}>
                        {hours > 24 && <AlertTriangle size={12} className="mr-1 inline" />}
                        {row.waitingSince ? formatAge(hours) : "—"}
                      </td>
                      <td className="p-2">
                        {req?.source_type === "SO" ? <span className="rounded bg-muted px-2 py-0.5 text-xs">Customer order</span> : "MTS"}
                      </td>
                      <td className="p-2">{req?.required_by ?? "—"}</td>
                      <td className="p-2">
                        {can("qc.inspect") && (
                          <Button size="sm" onClick={() => openInspect(row)}>
                            {row.openInspectionId ? "Continue" : "Inspect"}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab !== "pending" && (() => {
        const source = tab === "in_progress" ? draftInspections : tab === "completed" ? completedInspections : allInspections;
        const rows = (source.data ?? []).filter((i) => {
          const wo = woFor(i.work_order);
          if (itemFilter && String(wo?.item ?? "") !== itemFilter) return false;
          if (workOrderFilter && String(i.work_order) !== workOrderFilter) return false;
          if (from && i.at && i.at < from) return false;
          if (to && i.at && i.at > `${to}T23:59:59`) return false;
          if (search) {
            const q = search.toLowerCase();
            const hay = `${i.number} ${wo?.number ?? ""} ${itemLabel(wo?.item)}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        }).sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
        return source.isPending || refs.isPending ? (
          <CardSkeleton />
        ) : source.isError ? (
          <DataState error onRetry={() => void source.refetch()} />
        ) : !rows.length ? (
          <DataState title="No inspections match these filters." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="p-2">QC number</th>
                  <th className="p-2">Work order</th>
                  <th className="p-2">Inspected</th>
                  <th className="p-2">Accepted</th>
                  <th className="p-2">Rework</th>
                  <th className="p-2">Scrap</th>
                  <th className="p-2">Result</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">Date</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => {
                  const wo = woFor(i.work_order);
                  const result = Number(i.accepted_base) > 0 && Number(i.rework_base) === 0 && Number(i.scrap_base) === 0 ? "Pass" : i.status === "COMPLETED" ? "Mixed/fail" : "—";
                  return (
                    <tr key={i.id} className="border-b border-border">
                      <td className="p-2 font-medium">{i.number}</td>
                      <td className="p-2">{wo ? <a href={`#production/work-orders/${wo.id}`} className="text-primary underline-offset-4 hover:underline">{wo.number}</a> : `WO #${i.work_order}`}</td>
                      <td className="p-2">{i.qty_base}</td>
                      <td className="p-2">{i.accepted_base}</td>
                      <td className="p-2">{i.rework_base}</td>
                      <td className="p-2">{i.scrap_base}</td>
                      <td className="p-2">{result}</td>
                      <td className="p-2"><StatusBadge label={i.status} tone={INSPECTION_TONE[i.status] ?? "muted"} /></td>
                      <td className="p-2">{i.at ? new Date(i.at).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}</td>
                      <td className="p-2">
                        <a href={`#production/qc/${i.id}`} className="text-primary underline-offset-4 hover:underline">
                          {i.status === "DRAFT" ? "Continue" : "View"}
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })()}

      {starting && (
        <StartInspectionDialog
          workOrder={starting.wo}
          pending={starting.pending}
          onClose={() => setStarting(null)}
          onStarted={(id) => { window.location.hash = `production/qc/${id}`; }}
        />
      )}
    </section>
  );
}

function StartInspectionDialog({
  workOrder, pending, onClose, onStarted,
}: {
  workOrder: ProdWorkOrder;
  pending: number;
  onClose: () => void;
  onStarted: (id: number) => void;
}) {
  const [qty, setQty] = useState(String(pending));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const n = Number(qty) || 0;
  const valid = n > 0 && n <= pending + 1e-9;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await qcApi.create(workOrder.id, { version: workOrder.version, qty }, crypto.randomUUID());
      onStarted(created.id);
    } catch (cause) {
      setError(cause as Error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onOpenChange={(open) => { if (!open) onClose(); }} title={`Start inspection — ${workOrder.number}`}>
      <div className="space-y-4">
        {error && <RequestErrorBanner error={error} />}
        <p className="text-sm text-muted-foreground">Pending final QC: <strong>{pending}</strong></p>
        <label className="block text-sm">
          <span className="font-medium">Qty to inspect</span>
          <input className="q-input mt-1 w-full" type="number" min="0.0001" step="0.0001" value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        {!valid && <p className="q-error">Enter a quantity greater than 0 and no more than the pending qty ({pending}).</p>}
        <div className="flex gap-3">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={!valid || busy} onClick={() => void submit()}>{busy ? "Starting…" : "Start"}</Button>
        </div>
      </div>
    </Modal>
  );
}
