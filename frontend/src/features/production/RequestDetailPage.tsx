import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { StatusBadge, Banner, type BadgeTone } from "../../components/sales/ui";
import { itemApi } from "../../api/items";
import { masterApi } from "../../api/masters";
import { useProductionPermissions } from "./useProductionPermissions";
import { requestApi } from "./api/requests";
import { qcApi } from "./api/qc";
import { ReasonDialog, PlanDialog } from "./RequestDialogs";
import { toast } from "../../components/ui/toast";
import type { RequestPriority, RequestStatus } from "./types";

const STATUS_TONE: Record<RequestStatus, BadgeTone> = {
  NEW: "muted", PLANNED: "blue", IN_PROGRESS: "purple", ON_HOLD: "amber",
  COMPLETED: "green", CANCELLED: "red", SHORT_CLOSED: "outline",
};
const PRIORITY_TONE: Record<RequestPriority, BadgeTone> = { LOW: "muted", NORMAL: "outline", HIGH: "amber", URGENT: "red" };

function useReferences() {
  return useQuery({
    queryKey: ["production-requests", "references"],
    queryFn: async () => {
      const [items, uoms] = await Promise.all([itemApi.list(), masterApi.list("uoms")]);
      return { items, uoms };
    },
  });
}

export function RequestDetailPage({ id }: { id: number }) {
  const { can } = useProductionPermissions();
  const client = useQueryClient();
  const refs = useReferences();
  const detail = useQuery({ queryKey: ["production-requests", "detail", id], queryFn: () => requestApi.detail(id) });
  const inspections = useQuery({
    queryKey: ["production-requests", "qc-inspections", id, detail.data?.work_orders.map((w) => w.id)],
    enabled: !!detail.data?.work_orders.length,
    queryFn: async () => {
      const lists = await Promise.all(
        (detail.data?.work_orders ?? []).map((wo) => qcApi.list({ work_order: wo.id, page_size: 100 }).then((p) => p.results)),
      );
      return lists.flat().filter((i) => i.status === "COMPLETED" && Number(i.accepted_base) > 0);
    },
  });
  const [dialog, setDialog] = useState<"hold" | "cancel" | "short-close" | "plan" | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  if (detail.isPending) return <CardSkeleton />;
  if (detail.isError) return <DataState error onRetry={() => void detail.refetch()} />;
  const row = detail.data!;

  const invalidate = () => client.invalidateQueries({ queryKey: ["production-requests"] });
  const item = refs.data?.items.find((i) => i.id === row.item);
  const uom = refs.data?.uoms.find((u) => u.id === row.uom);

  const canPlan = (row.status === "NEW" || row.status === "PLANNED") && can("production.plan");
  const canHold = ["NEW", "PLANNED", "IN_PROGRESS"].includes(row.status) && can("production_request.cancel");
  const canResume = row.status === "ON_HOLD" && can("production_request.cancel");
  const canCancel = (row.status === "NEW" || row.status === "PLANNED") && can("production_request.cancel");
  const canShortClose = row.status === "IN_PROGRESS" && can("production_request.cancel");

  const resume = async () => {
    setBusyAction(true);
    try {
      await requestApi.resume(row.id, { version: row.version }, crypto.randomUUID());
      await invalidate();
      await detail.refetch();
      toast({ title: "Request resumed" });
    } catch (cause) {
      toast({ title: "Couldn’t resume", description: (cause as Error).message, tone: "error" });
    } finally {
      setBusyAction(false);
    }
  };

  const requestedBase = Number(row.qty_base);
  const stages: { label: string; value: number }[] = [
    { label: "Requested", value: requestedBase },
    { label: "Planned", value: Number(row.qty_planned_base) },
    { label: "Completed", value: Number(row.qty_completed_base) },
    { label: "Accepted", value: Number(row.qty_accepted_base) },
  ];

  return (
    <section className="space-y-5">
      <a href="#production/requests" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <ArrowLeft size={14} /> Back to Production Requests
      </a>

      <div className="dashboard-card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold">{row.number}</h2>
          <StatusBadge label={row.status.replace("_", " ")} tone={STATUS_TONE[row.status]} />
          <StatusBadge label={row.priority} tone={PRIORITY_TONE[row.priority]} />
        </div>
        <div className="flex flex-wrap gap-2">
          {canPlan && (
            <Button onClick={() => setDialog("plan")} disabled={row.needs_engineering}>Plan</Button>
          )}
          {canHold && <Button variant="outline" onClick={() => setDialog("hold")}>Hold</Button>}
          {canResume && <Button variant="outline" disabled={busyAction} onClick={() => void resume()}>Resume</Button>}
          {canCancel && <Button variant="outline" onClick={() => setDialog("cancel")}>Cancel</Button>}
          {canShortClose && <Button variant="outline" onClick={() => setDialog("short-close")}>Short-close</Button>}
        </div>
      </div>

      {row.needs_engineering && (
        <Banner tone="warning" title="Needs engineering">
          <p>This item has no active BOM or routing, so it cannot be planned yet.</p>
          <ul className="mt-1 list-disc pl-5">
            {row.engineering_reasons.map((reason, i) => <li key={i}>{reason}</li>)}
          </ul>
          <div className="mt-2 flex gap-3">
            <a href={`#production/routings?item=${row.item}`} className="font-medium underline">Routings</a>
            <a href={`#production/boms?item=${row.item}`} className="font-medium underline">BOMs</a>
          </div>
        </Banner>
      )}
      {row.at_risk && (
        <Banner tone="warning" title="At risk">
          <ul className="list-disc pl-5">
            {row.at_risk_reasons.map((reason, i) => <li key={i}>{reason}</li>)}
          </ul>
        </Banner>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard label="Source">
          {row.source_type === "MTS" ? (
            <p>Make to stock — {row.notes || "No reason given"}</p>
          ) : (
            <a href={`#crm/orders/${row.source_id}`} className="text-primary underline-offset-4 hover:underline">Sales order #{row.source_id}</a>
          )}
        </SummaryCard>
        <SummaryCard label="Item and quantity">
          <p>{item ? `${item.code} · ${item.name}` : `Item ${row.item}`}</p>
          <p className="text-muted-foreground">{row.qty} {uom?.code ?? ""}</p>
        </SummaryCard>
        <SummaryCard label="Required by">
          <p>{row.required_by}</p>
          {row.expected_completion && <p className="text-muted-foreground">Expected: {row.expected_completion}</p>}
        </SummaryCard>
        <SummaryCard label="Engineering">
          <p>BOM: {row.bom ?? "—"}</p>
          <p>Routing: {row.routing ?? "—"}</p>
        </SummaryCard>
      </div>

      <div className="dashboard-card space-y-3 p-4 sm:p-6">
        <h3 className="font-semibold">Progress</h3>
        <div className="flex items-center gap-2 overflow-x-auto">
          {stages.map((stage, i) => (
            <div key={stage.label} className="flex items-center gap-2">
              <div className="rounded-lg border border-border px-3 py-2 text-center">
                <p className="text-xs text-muted-foreground">{stage.label}</p>
                <p className="font-semibold">{stage.value}</p>
              </div>
              {i < stages.length - 1 && <span className="text-muted-foreground">→</span>}
            </div>
          ))}
        </div>
        {!!inspections.data?.length && (
          <div className="pt-2 text-sm">
            <p className="font-medium">Accepted via QC:</p>
            <ul className="list-disc space-y-0.5 pl-5">
              {inspections.data.map((i) => (
                <li key={i.id}>
                  <a href={`#production/qc/${i.id}`} className="text-primary underline-offset-4 hover:underline">{i.number}</a>
                  {" "}— {i.accepted_base} accepted
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">FG batch numbers aren&rsquo;t exposed by the API.</p>
          </div>
        )}
      </div>

      <div className="dashboard-card space-y-3 p-4 sm:p-6">
        <h3 className="font-semibold">Work orders</h3>
        {row.work_orders.length === 0 ? (
          <DataState title="No work orders planned yet." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="p-2">Number</th>
                  <th className="p-2">Qty</th>
                  <th className="p-2">Planned start</th>
                  <th className="p-2">Planned end</th>
                  <th className="p-2">Status</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {row.work_orders.map((wo) => (
                  <tr key={wo.id} className="border-b border-border">
                    <td className="p-2 font-medium">
                      <a href={`#production/work-orders/${wo.id}`} className="text-primary underline-offset-4 hover:underline">{wo.number}</a>
                    </td>
                    <td className="p-2">{wo.qty} {uom?.code ?? ""}</td>
                    <td className="p-2">{wo.planned_start ? new Date(wo.planned_start).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}</td>
                    <td className="p-2">{wo.planned_end ? new Date(wo.planned_end).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}</td>
                    <td className="p-2">{wo.status.replace("_", " ")}</td>
                    <td className="p-2">{wo.at_risk && <AlertTriangle size={14} className="text-accent" aria-label="At risk" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="dashboard-card space-y-3 p-4 sm:p-6">
        <h3 className="font-semibold">Status history</h3>
        {row.history.length === 0 ? (
          <DataState title="No status changes yet." />
        ) : (
          <ol className="space-y-3">
            {row.history.map((entry) => (
              <li key={entry.id} className="rounded-lg border border-border p-3 text-sm">
                {entry.from_status || "—"} → {entry.to_status}
                <p className="text-muted-foreground">
                  {new Date(entry.at).toLocaleString("en-AE", { timeZone: "Asia/Dubai" })}
                  {entry.user ? ` · User #${entry.user}` : ""}
                  {entry.reason ? ` · ${entry.reason}` : ""}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>

      {dialog === "plan" && (
        <PlanDialog
          request={row}
          onClose={() => setDialog(null)}
          onPlanned={() => { setDialog(null); void invalidate(); void detail.refetch(); }}
        />
      )}
      {(dialog === "hold" || dialog === "cancel" || dialog === "short-close") && (
        <ReasonDialog
          open
          title={dialog === "hold" ? "Hold request" : dialog === "cancel" ? "Cancel request" : "Short-close request"}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            const action = dialog === "hold" ? requestApi.hold : dialog === "cancel" ? requestApi.cancel : requestApi.shortClose;
            await action(row.id, { version: row.version, reason }, crypto.randomUUID());
            setDialog(null);
            await invalidate();
            await detail.refetch();
            toast({ title: dialog === "hold" ? "Request on hold" : dialog === "cancel" ? "Request cancelled" : "Request short-closed" });
          }}
        />
      )}
    </section>
  );
}

function SummaryCard({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="dashboard-card space-y-1 p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="text-sm">{children}</div>
    </div>
  );
}
