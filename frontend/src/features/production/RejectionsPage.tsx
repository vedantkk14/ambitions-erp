import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { itemApi } from "../../api/items";
import { engineeringApi, useMockProduction } from "./api/engineering";
import { jobCardApi, productionOutputApi } from "./api/jobCards";
import { workOrderApi } from "./api/workOrders";
import { replaceQuery, useHashRoute } from "../../lib/route";
import { DispositionDialog, type ReasonCodeOption } from "./RejectionDialogs";
import type { JobCard, ProdWorkOrder, ProductionOutput, WorkOrderOperationRow } from "./types";

type Tab = "pending" | "reworked" | "scrapped" | "all";
const TABS: { value: Tab; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "reworked", label: "Reworked" },
  { value: "scrapped", label: "Scrapped" },
  { value: "all", label: "All" },
];

function resolveOperation(wo: ProdWorkOrder | undefined, operationId: number | undefined): WorkOrderOperationRow | undefined {
  if (!wo || operationId === undefined) return undefined;
  return wo.operations.find((op) => Number((op as { id?: number }).id) === operationId);
}

/** Scans `production-outputs?is_correction=false` across pages, bounded at 1000 rows, and keeps
 * rows with `rejected_base > 0` — there is no dedicated "pending rejections" endpoint and
 * `ProductionOutputViewSet.filterset_fields` has no shortage/date/work-order filter (confirmed in
 * views.py), so everything beyond job_card/is_correction runs client-side. */
function useRejectionOutputs() {
  return useQuery({
    queryKey: ["rejections", "outputs"],
    queryFn: async () => {
      const rows: ProductionOutput[] = [];
      for (let page = 1; rows.length < 1000; page += 1) {
        const batch = await productionOutputApi.listPage(page);
        rows.push(...batch.results);
        if (!batch.next) break;
      }
      return rows.filter((row) => Number(row.rejected_base) > 0);
    },
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

function useJobCards(ids: number[]) {
  return useQuery({
    queryKey: ["rejections", "job-cards", ids],
    enabled: ids.length > 0,
    queryFn: async () => {
      const entries = await Promise.all(
        ids.slice(0, 300).map(async (id): Promise<readonly [number, JobCard | null]> => {
          try { return [id, await jobCardApi.detail(id)]; } catch { return [id, null]; }
        }),
      );
      return new Map(entries.filter(([, v]) => v !== null) as [number, JobCard][]);
    },
  });
}

/** JobCard has no "disposition ledger" — `dispose_rejection` either creates a rework JobCard
 * (`rework_of` points at the ORIGINAL job card, not at the specific output row) or calls the
 * inventory fake's `record_scrap` with no production-side record at all. So once an output row is
 * fully dispositioned there's no field saying whether it went to rework, scrap, or a mix of both —
 * this fetches each affected work order's job cards (bounded, cached per WO) and infers "reworked"
 * from the presence of ANY rework card referencing that job_card. A row split between rework and
 * scrap will only ever show up under one tab. Flagged as a TODO: ask backend for a disposition
 * history table instead of inferring it. */
function useSiblingJobCards(workOrderIds: number[]) {
  return useQuery({
    queryKey: ["rejections", "siblings", workOrderIds],
    enabled: workOrderIds.length > 0,
    queryFn: async () => {
      const entries = await Promise.all(
        workOrderIds.map(async (woId): Promise<readonly [number, JobCard[]]> => {
          const batch = await jobCardApi.list({ work_order: woId, page_size: 100 });
          return [woId, batch.results];
        }),
      );
      return new Map(entries);
    },
  });
}

function useReferences() {
  return useQuery({
    queryKey: ["rejections", "refs"],
    queryFn: async () => {
      const [items, workCentres, workOrders, rejectionReasons, reworkReasons, scrapReasons] = await Promise.all([
        itemApi.list(),
        engineeringApi.list("work-centres"),
        workOrderApi.list({ page_size: 500 }),
        engineeringApi.list("reason-codes", { category: "REJECTION" }),
        engineeringApi.list("reason-codes", { category: "REWORK" }),
        engineeringApi.list("reason-codes", { category: "SCRAP" }),
      ]);
      return {
        items,
        workCentres,
        rejectionReasons: rejectionReasons as ReasonCodeOption[],
        reworkReasons: reworkReasons as ReasonCodeOption[],
        scrapReasons: scrapReasons as ReasonCodeOption[],
        workOrdersById: new Map(workOrders.results.map((wo) => [wo.id, wo])),
      };
    },
  });
}

function ageHours(at: string, now: number): number {
  return (now - new Date(at).getTime()) / 3_600_000;
}

function formatAge(hours: number): string {
  if (hours < 1) return "<1h";
  if (hours < 48) return `${Math.floor(hours)}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function RejectionsPage() {
  const { query } = useHashRoute();
  const tab = (query.get("tab") ?? "pending") as Tab;
  const workCentre = query.get("work_centre") ?? "";
  const operation = query.get("operation") ?? "";
  const item = query.get("item") ?? "";
  const workOrder = query.get("work_order") ?? "";
  const reason = query.get("reason") ?? "";
  const jobCardFilter = query.get("job_card") ?? "";
  const from = query.get("from") ?? "";
  const to = query.get("to") ?? "";
  const search = query.get("q") ?? "";
  const [disposing, setDisposing] = useState<ProductionOutput | null>(null);
  const now = Date.now();

  const outputs = useRejectionOutputs();
  const jobCardIds = useMemo(() => [...new Set((outputs.data ?? []).map((o) => o.job_card))], [outputs.data]);
  const jobCards = useJobCards(jobCardIds);
  const refs = useReferences();
  const workOrderIds = useMemo(
    () => [...new Set([...(jobCards.data?.values() ?? [])].map((c) => c.work_order))],
    [jobCards.data],
  );
  const siblings = useSiblingJobCards(workOrderIds);

  const loading = outputs.isPending || refs.isPending || (jobCardIds.length > 0 && jobCards.isPending);
  const hasError = outputs.isError || refs.isError;

  const rows = useMemo(() => {
    if (!outputs.data || !jobCards.data || !refs.data) return [];
    return outputs.data.map((output) => {
      const card = jobCards.data!.get(output.job_card) ?? null;
      const wo = card ? refs.data!.workOrdersById.get(card.work_order) : undefined;
      const op = resolveOperation(wo, card?.operation);
      const pending = Math.max(0, Number(output.rejected_base) - Number(output.rejected_disposed_base));
      const fullyDone = pending <= 1e-9;
      const siblingCards = card ? siblings.data?.get(card.work_order) ?? [] : [];
      const hasRework = siblingCards.some((c) => c.is_rework && c.rework_of === output.job_card);
      return { output, card, wo, op, pending, fullyDone, hasRework };
    });
  }, [outputs.data, jobCards.data, refs.data, siblings.data]);

  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (tab === "pending" && r.fullyDone) return false;
      if (tab === "reworked" && !(r.fullyDone && r.hasRework)) return false;
      if (tab === "scrapped" && !(r.fullyDone && !r.hasRework)) return false;
      if (workCentre && String(r.op?.work_centre ?? "") !== workCentre) return false;
      if (operation && r.op?.name !== operation) return false;
      if (item && String(r.wo?.item ?? "") !== item) return false;
      if (workOrder && String(r.card?.work_order ?? "") !== workOrder) return false;
      if (jobCardFilter && String(r.output.job_card) !== jobCardFilter) return false;
      if (reason && String(r.output.rejected_reason ?? "") !== reason) return false;
      if (from && r.output.at < from) return false;
      if (to && r.output.at > `${to}T23:59:59`) return false;
      if (search) {
        const q = search.toLowerCase();
        const hay = `${r.wo?.number ?? ""} ${r.card?.number ?? ""} ${refs.data?.items.find((i) => i.id === r.wo?.item)?.code ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => a.output.at.localeCompare(b.output.at));
  }, [rows, tab, workCentre, operation, item, workOrder, jobCardFilter, reason, from, to, search, refs.data]);

  const pendingRows = rows.filter((r) => !r.fullyDone);
  const pendingQty = pendingRows.reduce((sum, r) => sum + r.pending, 0);
  const oldestPendingAge = pendingRows.length
    ? Math.max(...pendingRows.map((r) => ageHours(r.output.at, now)))
    : 0;
  const weekAgo = now - 7 * 24 * 3_600_000;
  const reasonCounts = new Map<number, number>();
  for (const r of rows) {
    if (r.output.rejected_reason && new Date(r.output.at).getTime() >= weekAgo) {
      reasonCounts.set(r.output.rejected_reason, (reasonCounts.get(r.output.rejected_reason) ?? 0) + 1);
    }
  }
  const topReasons = [...reasonCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id, count]) => `${refs.data?.rejectionReasons.find((r) => r.id === id)?.name ?? `#${id}`} (${count})`);

  const itemLabel = (id: number | undefined) => (id ? refs.data?.items.find((i) => i.id === id)?.code ?? `Item ${id}` : "—");

  return (
    <section className="dashboard-card min-w-0 space-y-4 p-4 sm:p-6">
      <div>
        <h2 className="text-lg font-semibold">Rejections</h2>
        <p className="text-sm text-muted-foreground">Rejected output awaiting a decision: fix it (rework) or scrap it. Nothing rejected is forgotten.</p>
      </div>
      {useMockProduction && <p className="text-xs text-muted-foreground">Demo records · stock and disposition figures are simplified without the backend</p>}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-border p-3">
          <p className="text-xs text-muted-foreground">Pending</p>
          <p className="text-lg font-semibold">{pendingQty.toFixed(2)} across {pendingRows.length} entries</p>
        </div>
        <div className="rounded-lg border border-border p-3">
          <p className="text-xs text-muted-foreground">Oldest pending</p>
          <p className="text-lg font-semibold">{pendingRows.length ? formatAge(oldestPendingAge) : "—"}</p>
        </div>
        <div className="rounded-lg border border-border p-3">
          <p className="text-xs text-muted-foreground">Top reasons this week</p>
          <p className="text-sm font-medium">{topReasons.length ? topReasons.join(" · ") : "—"}</p>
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
        <input className="q-input min-w-0 flex-1" aria-label="Search" placeholder="Search WO / JC / item…" value={search} onChange={(e) => replaceQuery({ q: e.target.value || undefined })} />
        <select className="q-input !w-auto min-w-[10rem]" aria-label="Work centre" value={workCentre} onChange={(e) => replaceQuery({ work_centre: e.target.value || undefined })}>
          <option value="">All work centres</option>
          {refs.data?.workCentres.filter((w) => w.is_active).map((w) => <option key={w.id} value={w.id}>{w.code ?? ""} · {w.name ?? ""}</option>)}
        </select>
        <select className="q-input !w-auto min-w-[10rem]" aria-label="Item" value={item} onChange={(e) => replaceQuery({ item: e.target.value || undefined })}>
          <option value="">All items</option>
          {refs.data?.items.filter((i) => i.is_active).map((i) => <option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}
        </select>
        <select className="q-input !w-auto min-w-[9rem]" aria-label="Reason" value={reason} onChange={(e) => replaceQuery({ reason: e.target.value || undefined })}>
          <option value="">All reasons</option>
          {refs.data?.rejectionReasons.map((r) => <option key={r.id} value={r.id}>{r.code ?? ""} · {r.name ?? ""}</option>)}
        </select>
        <label className="text-sm">From
          <input type="date" className="q-input !w-auto mt-1" value={from} onChange={(e) => replaceQuery({ from: e.target.value || undefined })} />
        </label>
        <label className="text-sm">To
          <input type="date" className="q-input !w-auto mt-1" value={to} onChange={(e) => replaceQuery({ to: e.target.value || undefined })} />
        </label>
      </div>

      {loading ? (
        <CardSkeleton />
      ) : hasError ? (
        <DataState error onRetry={() => { void outputs.refetch(); void refs.refetch(); }} />
      ) : !filtered.length ? (
        <DataState title="No rejections match these filters." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="p-2">Date</th>
                <th className="p-2">Work order</th>
                <th className="p-2">Item</th>
                <th className="p-2">Operation</th>
                <th className="p-2">Job card</th>
                <th className="p-2">Qty</th>
                <th className="p-2">Reason</th>
                <th className="p-2">Recorded by</th>
                <th className="p-2">Age</th>
                <th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {filtered.map(({ output, card, wo, op, pending, fullyDone, hasRework }) => {
                const hours = ageHours(output.at, now);
                const reasonName = refs.data?.rejectionReasons.find((r) => r.id === output.rejected_reason)?.name ?? "—";
                return (
                  <tr key={output.id} className="border-b border-border">
                    <td className="p-2">{new Date(output.at).toLocaleString("en-AE", { timeZone: "Asia/Dubai" })}</td>
                    <td className="p-2">
                      {wo ? <a href={`#production/work-orders/${wo.id}`} className="text-primary underline-offset-4 hover:underline">{wo.number}</a> : "—"}
                    </td>
                    <td className="p-2">{itemLabel(wo?.item)}</td>
                    <td className="p-2">{op ? `${op.sequence} · ${op.name}` : "—"}</td>
                    <td className="p-2">
                      {card ? <a href={`#production/job-cards/${card.id}`} className="text-primary underline-offset-4 hover:underline">{card.number}</a> : "—"}
                    </td>
                    <td className="p-2">
                      {fullyDone ? output.rejected_base : <>{pending} <span className="text-xs text-muted-foreground">pending of {output.rejected_base}</span></>}
                      {fullyDone && (hasRework ? <span className="ml-1 text-xs text-purple-700">(reworked)</span> : <span className="ml-1 text-xs text-muted-foreground">(scrapped)</span>)}
                    </td>
                    <td className="p-2">{reasonName}</td>
                    <td className="p-2">{output.created_by?.full_name ?? "—"}</td>
                    <td className={hours > 24 && !fullyDone ? "p-2 font-semibold text-red-700" : "p-2"}>
                      {!fullyDone && hours > 24 && <AlertTriangle size={12} className="mr-1 inline" />}
                      {formatAge(hours)}
                    </td>
                    <td className="p-2">
                      {!fullyDone && (
                        <Button size="sm" variant="outline" onClick={() => setDisposing(output)}>Disposition</Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {disposing && (() => {
        const row = rows.find((r) => r.output.id === disposing.id);
        return (
          <DispositionDialog
            output={disposing}
            pending={row?.pending ?? 0}
            operations={row?.wo?.operations ?? []}
            defaultOperationId={row?.card?.operation ?? null}
            reworkReasons={refs.data?.reworkReasons ?? []}
            scrapReasons={refs.data?.scrapReasons ?? []}
            onClose={() => setDisposing(null)}
            onDisposed={() => {
              setDisposing(null);
              void outputs.refetch();
              void siblings.refetch();
            }}
          />
        );
      })()}
    </section>
  );
}
