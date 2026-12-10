import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { StatusBadge, Banner, type BadgeTone } from "../../components/sales/ui";
import { itemApi } from "../../api/items";
import { masterApi } from "../../api/masters";
import { engineeringApi } from "./api/engineering";
import { useProductionPermissions } from "./useProductionPermissions";
import { workOrderApi, woMaterialRequestApi } from "./api/workOrders";
import { jobCardApi, productionOutputApi } from "./api/jobCards";
import { qcApi } from "./api/qc";
import { requestApi } from "./api/requests";
import { WO_STATUS_TONE } from "./WorkOrdersListPage";
import { ReasonDialog } from "./RequestDialogs";
import { RescheduleDialog, ReleaseDialog } from "./WorkOrderDialogs";
import { MaterialRequestPanel } from "./MaterialRequestPanel";
import { toast } from "../../components/ui/toast";
import type { RequestPriority, WorkOrderOperationRow } from "./types";

function useReferences(enabled: boolean) {
  return useQuery({
    queryKey: ["work-order-detail", "references"],
    enabled,
    queryFn: async () => {
      const [items, uoms, workCentres, machines, locations] = await Promise.all([
        itemApi.list(),
        masterApi.list("uoms"),
        engineeringApi.list("work-centres"),
        engineeringApi.list("machines"),
        masterApi.list("locations"),
      ]);
      return { items, uoms, workCentres, machines, locations };
    },
  });
}

export function WorkOrderDetailPage({ id }: { id: number }) {
  const { can } = useProductionPermissions();
  const client = useQueryClient();
  const detail = useQuery({ queryKey: ["work-orders", "detail", id], queryFn: () => workOrderApi.detail(id) });
  const refs = useReferences(detail.data !== undefined);
  const request = useQuery({
    queryKey: ["work-orders", "parent-request", detail.data?.production_request],
    enabled: detail.data !== undefined,
    queryFn: () => requestApi.detail(detail.data!.production_request),
  });
  const materials = useQuery({
    queryKey: ["work-orders", "materials", id],
    queryFn: () => woMaterialRequestApi.forWorkOrder(id),
  });
  const history = useQuery({
    queryKey: ["work-orders", "history", id],
    queryFn: () => workOrderApi.history(id),
  });
  const jobCards = useQuery({
    queryKey: ["work-orders", "job-cards", id],
    queryFn: () => jobCardApi.list({ work_order: id, page_size: 100 }),
  });
  // No endpoint rolls up "pending rejections" for a work order, so this fetches each of its job
  // cards' output history (bounded — a work order's own job cards are always a small set) and
  // sums rejected_base − rejected_disposed_base across non-correction rows.
  const pendingRejections = useQuery({
    queryKey: ["work-orders", "pending-rejections", id, jobCards.data?.results.map((c) => c.id)],
    enabled: !!jobCards.data,
    queryFn: async () => {
      const lists = await Promise.all(
        (jobCards.data?.results ?? []).map((c) => productionOutputApi.listForJobCard(c.id)),
      );
      return lists.flat().reduce((sum, o) => (o.is_correction ? sum : sum + Math.max(0, Number(o.rejected_base) - Number(o.rejected_disposed_base))), 0);
    },
  });
  const inspections = useQuery({
    queryKey: ["work-orders", "qc-inspections", id],
    queryFn: async () => (await qcApi.list({ work_order: id, page_size: 100 })).results,
  });
  // Replicates `selectors.pending_qc_qty` exactly (no API field exposes it): good output at the
  // work order's LAST operation's job cards, minus qty_base of every non-cancelled inspection.
  const pendingQc = useQuery({
    queryKey: ["work-orders", "pending-qc", id, jobCards.data?.results.map((c) => c.id), inspections.data?.map((i) => i.id)],
    enabled: !!jobCards.data && !!inspections.data && detail.data !== undefined,
    queryFn: async () => {
      const lastSequence = detail.data!.operations.reduce((max, op) => Math.max(max, op.sequence), -Infinity);
      if (!Number.isFinite(lastSequence)) return 0;
      const lastOpId = detail.data!.operations.find((op) => op.sequence === lastSequence)?.id as number | undefined;
      const lastOpCards = (jobCards.data?.results ?? []).filter((c) => c.operation === lastOpId);
      const outputs = (await Promise.all(lastOpCards.map((c) => productionOutputApi.listForJobCard(c.id)))).flat();
      const produced = outputs.reduce((sum, o) => sum + Number(o.good_base), 0);
      const inspected = (inspections.data ?? []).filter((i) => i.status !== "CANCELLED").reduce((sum, i) => sum + Number(i.qty_base), 0);
      return Math.max(0, produced - inspected);
    },
  });
  const openInspection = inspections.data?.find((i) => i.status === "DRAFT") ?? null;
  const [tab, setTab] = useState<"overview" | "operations" | "materials" | "history">("overview");
  const [dialog, setDialog] = useState<"hold" | "cancel" | "short-close" | "reschedule" | "release" | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  if (detail.isPending) return <CardSkeleton />;
  if (detail.isError) return <DataState error onRetry={() => void detail.refetch()} />;
  const row = detail.data!;

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ["work-orders"] });
    void client.invalidateQueries({ queryKey: ["production-requests"] });
  };
  const item = refs.data?.items.find((i) => i.id === row.item);
  const uom = refs.data?.uoms.find((u) => u.id === row.uom);

  const canReschedule = ["PLANNED", "RELEASED", "IN_PROGRESS"].includes(row.status) && can("production.plan");
  const canRelease = row.status === "PLANNED" && can("work_order.release");
  const canReleaseShort = can("work_order.release_short");
  const canHold = ["DRAFT", "PLANNED", "RELEASED", "IN_PROGRESS"].includes(row.status) && can("work_order.hold");
  const canResume = row.status === "ON_HOLD" && can("work_order.hold");
  const canCancel = ["DRAFT", "PLANNED", "RELEASED"].includes(row.status) && can("work_order.hold");
  const canShortClose = ["IN_PROGRESS", "ON_HOLD"].includes(row.status) && can("work_order.close");

  const resume = async () => {
    setBusyAction(true);
    try {
      await workOrderApi.resume(row.id, { version: row.version }, crypto.randomUUID());
      invalidate();
      await detail.refetch();
      toast({ title: "Work order resumed" });
    } catch (cause) {
      toast({ title: "Couldn’t resume", description: (cause as Error).message, tone: "error" });
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <section className="space-y-5">
      <a href="#production/work-orders" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <ArrowLeft size={14} /> Back to Work Orders
      </a>

      <div className="dashboard-card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold">{row.number}</h2>
          <StatusBadge label={row.status.replace("_", " ")} tone={WO_STATUS_TONE[row.status]} />
          <StatusBadge label={row.priority} tone={PRIORITY_TONE[row.priority]} />
          <span className="text-sm text-muted-foreground">
            {item ? `${item.code} · ${item.name}` : `Item ${row.item}`} · {row.qty} {uom?.code ?? ""}
          </span>
          {request.data && (
            <a href={`#production/requests/${row.production_request}`} className="text-sm text-primary underline-offset-4 hover:underline">
              {request.data.number}
            </a>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {canReschedule && <Button variant="outline" onClick={() => setDialog("reschedule")}>Reschedule</Button>}
          {canRelease && <Button onClick={() => setDialog("release")}>Release</Button>}
          {canHold && <Button variant="outline" onClick={() => setDialog("hold")}>Hold</Button>}
          {canResume && <Button variant="outline" disabled={busyAction} onClick={() => void resume()}>Resume</Button>}
          {canCancel && <Button variant="outline" onClick={() => setDialog("cancel")}>Cancel</Button>}
          {canShortClose && <Button variant="outline" onClick={() => setDialog("short-close")}>Short-close</Button>}
          {can("qc.inspect") && !!pendingQc.data && pendingQc.data > 0 && (
            <Button
              variant="outline"
              onClick={() => { window.location.hash = openInspection ? `production/qc/${openInspection.id}` : `production/qc?tab=pending&work_order=${row.id}`; }}
            >
              Inspect
            </Button>
          )}
        </div>
      </div>

      {row.at_risk && (
        <Banner tone="warning" title="At risk">
          <ul className="list-disc pl-5">
            {row.at_risk_reasons.map((reason, i) => <li key={i}>{reason}</li>)}
          </ul>
        </Banner>
      )}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Work order sections">
        {([
          ["overview", "Overview"],
          ["operations", "Operations & schedule"],
          ["materials", "Materials"],
          ["history", "History"],
        ] as const).map(([value, label]) => (
          <Button key={value} size="sm" variant={tab === value ? "default" : "outline"} role="tab" aria-selected={tab === value} onClick={() => setTab(value)}>
            {label}
          </Button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryCard label="Output vs quantity">
            <p>Good: {row.qty_good_base}</p>
            <p>Rejected: {row.qty_rejected_base}</p>
            <p>Scrap: {row.qty_scrap_base}</p>
            <p>Accepted: {row.qty_accepted_base} / {row.qty_base}</p>
            {!!pendingRejections.data && pendingRejections.data > 0 && (
              <a href={`#production/rejections?work_order=${row.id}`} className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-accent underline-offset-4 hover:underline">
                {pendingRejections.data} rejected awaiting decision
              </a>
            )}
          </SummaryCard>
          <SummaryCard label="Schedule">
            <p>Planned: {fmt(row.planned_start)} → {fmt(row.planned_end)}</p>
            <p>Actual: {fmt(row.actual_start)} → {fmt(row.actual_end)}</p>
          </SummaryCard>
          <SummaryCard label="Priority">
            <StatusBadge label={row.priority} tone={PRIORITY_TONE[row.priority]} />
          </SummaryCard>
          <SummaryCard label="Engineering">
            <p>BOM: {row.bom ?? "—"}</p>
            <p>Routing: {row.routing ?? "—"}</p>
          </SummaryCard>
          <SummaryCard label="Quality">
            <p>Pending final QC: {pendingQc.isPending ? "…" : (pendingQc.data ?? 0)}</p>
            {!inspections.data?.length ? (
              <p className="text-muted-foreground">No inspections yet.</p>
            ) : (
              <ul className="space-y-0.5">
                {inspections.data.map((i) => (
                  <li key={i.id}>
                    <a href={`#production/qc/${i.id}`} className="text-primary underline-offset-4 hover:underline">{i.number}</a>
                    {" "}— {i.status === "COMPLETED" ? `accepted ${i.accepted_base}` : i.status.toLowerCase()}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">FG batch numbers aren&rsquo;t exposed by the API.</p>
          </SummaryCard>
        </div>
      )}

      {tab === "operations" && (
        <div className="dashboard-card space-y-4 p-4 sm:p-6">
          <h3 className="font-semibold">Operations</h3>
          {row.operations.length === 0 ? (
            <DataState title="No operations on this work order yet." />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="p-2">Seq</th>
                      <th className="p-2">Operation</th>
                      <th className="p-2">Work centre</th>
                      <th className="p-2">Machine</th>
                      <th className="p-2">Planned start → end</th>
                      <th className="p-2">Status</th>
                      <th className="p-2">Job card</th>
                    </tr>
                  </thead>
                  <tbody>
                    {row.operations.map((op) => {
                      const jc = jobCards.data?.results.find((c) => c.operation === Number((op as { id?: number }).id));
                      return (
                        <tr key={op.sequence} className="border-b border-border">
                          <td className="p-2">{op.sequence}</td>
                          <td className="p-2">{op.name}</td>
                          <td className="p-2">
                            {refs.data?.workCentres.find((w) => w.id === op.work_centre)?.name ?? op.work_centre}
                            <a
                              href={`#production/capacity?wc=${op.work_centre}&from=${(op.planned_start ?? new Date().toISOString()).slice(0, 10)}&to=${(op.planned_end ?? op.planned_start ?? new Date().toISOString()).slice(0, 10)}`}
                              className="ml-2 text-xs text-primary underline-offset-4 hover:underline"
                            >
                              View capacity
                            </a>
                          </td>
                          <td className="p-2">{op.planned_machine ? (refs.data?.machines.find((m) => m.id === op.planned_machine)?.name ?? op.planned_machine) : "—"}</td>
                          <td className="p-2">{fmt(op.planned_start)} → {fmt(op.planned_end)}</td>
                          <td className="p-2">{op.status ? op.status.replace("_", " ") : "—"}</td>
                          <td className="p-2">
                            {jc ? (
                              <a href={`#production/job-cards/${jc.id}`} className="text-primary underline-offset-4 hover:underline">{jc.number}</a>
                            ) : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <OperationsGantt operations={row.operations} />
            </>
          )}
        </div>
      )}

      {tab === "materials" && (
        <div className="dashboard-card space-y-3 p-4 sm:p-6">
          <h3 className="font-semibold">Material request</h3>
          {materials.isPending ? (
            <CardSkeleton />
          ) : materials.isError ? (
            <DataState error onRetry={() => void materials.refetch()} />
          ) : (
            <MaterialRequestPanel
              materialRequest={materials.data ?? null}
              workOrderId={row.id}
              refs={{
                itemLabel: (itemId) => refs.data?.items.find((i) => i.id === itemId)?.code ?? `Item ${itemId}`,
                uomCode: (uomId) => refs.data?.uoms.find((u) => u.id === uomId)?.code ?? "",
                uomDecimals: (uomId) => Number(refs.data?.uoms.find((u) => u.id === uomId)?.decimals ?? 4),
                locations: (refs.data?.locations ?? []).map((l) => ({ id: l.id, name: l.name })),
              }}
              can={can}
              onChanged={() => {
                invalidate();
                void materials.refetch();
                void detail.refetch();
              }}
            />
          )}
        </div>
      )}

      {tab === "history" && (
        <div className="dashboard-card space-y-3 p-4 sm:p-6">
          <h3 className="font-semibold">Status history</h3>
          {history.isPending ? (
            <CardSkeleton />
          ) : !history.data?.length ? (
            <DataState title="No status changes recorded. The API doesn't expose work-order status history yet." />
          ) : (
            <ol className="space-y-3">
              {history.data.map((entry) => (
                <li key={entry.id} className="rounded-lg border border-border p-3 text-sm">
                  {entry.from_status || "—"} → {entry.to_status}
                  <p className="text-muted-foreground">
                    {new Date(entry.at).toLocaleString("en-AE", { timeZone: "Asia/Dubai" })}
                    {entry.reason ? ` · ${entry.reason}` : ""}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      {dialog === "reschedule" && (
        <RescheduleDialog
          workOrder={row}
          requiredBy={request.data?.required_by ?? null}
          onClose={() => setDialog(null)}
          onRescheduled={() => { setDialog(null); invalidate(); void detail.refetch(); }}
        />
      )}
      {dialog === "release" && (
        <ReleaseDialog
          workOrder={row}
          canReleaseShort={canReleaseShort}
          onClose={() => setDialog(null)}
          onReleased={() => { setDialog(null); invalidate(); void detail.refetch(); }}
        />
      )}
      {(dialog === "hold" || dialog === "cancel" || dialog === "short-close") && (
        <ReasonDialog
          open
          title={dialog === "hold" ? "Hold work order" : dialog === "cancel" ? "Cancel work order" : "Short-close work order"}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            const action = dialog === "hold" ? workOrderApi.hold : dialog === "cancel" ? workOrderApi.cancel : workOrderApi.shortClose;
            await action(row.id, { version: row.version, reason }, crypto.randomUUID());
            setDialog(null);
            invalidate();
            await detail.refetch();
            toast({ title: dialog === "hold" ? "Work order on hold" : dialog === "cancel" ? "Work order cancelled" : "Work order short-closed" });
          }}
        />
      )}
    </section>
  );
}

const PRIORITY_TONE: Record<RequestPriority, BadgeTone> = { LOW: "muted", NORMAL: "outline", HIGH: "amber", URGENT: "red" };

function fmt(value: string | null) {
  return value ? new Date(value).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—";
}

function SummaryCard({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="dashboard-card space-y-1 p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="text-sm">{children}</div>
    </div>
  );
}

/** CSS-only Gantt: one row per operation, bars positioned by % across the shared [min start, max end] window. */
function OperationsGantt({ operations }: { operations: WorkOrderOperationRow[] }) {
  const starts = operations.map((op) => op.planned_start).filter((v): v is string => Boolean(v)).map((v) => new Date(v).getTime());
  const ends = operations.map((op) => op.planned_end).filter((v): v is string => Boolean(v)).map((v) => new Date(v).getTime());
  if (!starts.length || !ends.length) return null;
  const min = Math.min(...starts);
  const max = Math.max(...ends);
  const span = Math.max(max - min, 1);
  const pct = (t: number) => ((t - min) / span) * 100;
  const now = Date.now();
  const nowPct = now >= min && now <= max ? pct(now) : null;

  return (
    <div className="space-y-2" aria-label="Operation schedule, Gantt view">
      <div className="relative">
        {nowPct !== null && (
          <div className="absolute bottom-0 top-0 z-10 w-px bg-accent" style={{ left: `${nowPct}%` }} aria-hidden>
            <span className="absolute -top-5 -translate-x-1/2 text-[10px] text-accent">Today</span>
          </div>
        )}
        <div className="space-y-2">
          {operations.map((op) => {
            const start = op.planned_start ? new Date(op.planned_start).getTime() : null;
            const end = op.planned_end ? new Date(op.planned_end).getTime() : null;
            const left = start !== null ? pct(start) : 0;
            const width = start !== null && end !== null ? Math.max(pct(end) - left, 1) : 0;
            return (
              <div key={op.sequence} className="flex items-center gap-2">
                <span className="w-32 shrink-0 truncate text-xs text-muted-foreground">{op.sequence}. {op.name}</span>
                <div className="relative h-5 w-full rounded bg-muted">
                  {start !== null && end !== null && (
                    <span
                      className="absolute inset-y-0 rounded bg-primary/70"
                      style={{ left: `${left}%`, width: `${width}%` }}
                      title={`${fmt(op.planned_start)} → ${fmt(op.planned_end)}`}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
