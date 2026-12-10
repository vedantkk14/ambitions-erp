import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Tablet } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { StatusBadge, Banner } from "../../components/sales/ui";
import { itemApi } from "../../api/items";
import { masterApi } from "../../api/masters";
import { engineeringApi } from "./api/engineering";
import { jobCardApi, productionOutputApi } from "./api/jobCards";
import { workOrderApi, woMaterialRequestApi } from "./api/workOrders";
import { useProductionPermissions } from "./useProductionPermissions";
import { go } from "../../lib/route";
import { toast } from "../../components/ui/toast";
import { RequestErrorBanner } from "./RequestErrorBanner";
import { PauseDialog, RecordOutputDialog, CorrectionDialog } from "./JobCardDialogs";
import { JC_STATUS_TONE } from "./JobCardsPage";
import { useNow } from "./hooks";
import type { ProductionOutput } from "./types";

function useReferences() {
  return useQuery({
    queryKey: ["job-card-detail", "references"],
    queryFn: async () => {
      const [items, uoms, workCentres, machines, operators, shifts, locations] = await Promise.all([
        itemApi.list(),
        masterApi.list("uoms"),
        engineeringApi.list("work-centres"),
        engineeringApi.list("machines"),
        engineeringApi.list("operators"),
        engineeringApi.list("shifts"),
        masterApi.list("locations"),
      ]);
      return { items, uoms, workCentres, machines, operators, shifts, locations };
    },
  });
}

export function JobCardDetailPage({ id }: { id: number }) {
  const { can } = useProductionPermissions();
  const client = useQueryClient();
  const now = useNow(1_000);
  const detail = useQuery({ queryKey: ["job-cards", "detail", id], queryFn: () => jobCardApi.detail(id) });
  const refs = useReferences();
  const wo = useQuery({
    queryKey: ["job-cards", "work-order", detail.data?.work_order],
    enabled: detail.data !== undefined,
    queryFn: () => workOrderApi.detail(detail.data!.work_order),
  });
  const materials = useQuery({
    queryKey: ["job-cards", "materials", detail.data?.work_order],
    enabled: detail.data !== undefined,
    queryFn: () => woMaterialRequestApi.forWorkOrder(detail.data!.work_order),
  });
  const outputs = useQuery({
    queryKey: ["job-cards", "outputs", id],
    queryFn: () => productionOutputApi.listForJobCard(id),
  });
  const rejectionReasons = useQuery({
    queryKey: ["job-cards", "reasons", "REJECTION"],
    queryFn: () => engineeringApi.list("reason-codes", { category: "REJECTION" }),
  });
  const scrapReasons = useQuery({
    queryKey: ["job-cards", "reasons", "SCRAP"],
    queryFn: () => engineeringApi.list("reason-codes", { category: "SCRAP" }),
  });
  const pauseReasons = useQuery({
    queryKey: ["job-cards", "reasons", "pause"],
    queryFn: async () => {
      const [downtime, hold] = await Promise.all([
        engineeringApi.list("reason-codes", { category: "DOWNTIME" }),
        engineeringApi.list("reason-codes", { category: "HOLD" }),
      ]);
      return [...downtime, ...hold];
    },
  });

  const [dialog, setDialog] = useState<"pause" | "output" | null>(null);
  const [correcting, setCorrecting] = useState<ProductionOutput | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [assignMachine, setAssignMachine] = useState<number | "">("");
  const [assignOperators, setAssignOperators] = useState<number[]>([]);
  const [assignShift, setAssignShift] = useState<number | "">("");
  const [assignBusy, setAssignBusy] = useState(false);
  const [assignError, setAssignError] = useState<Error | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  if (detail.isPending) return <CardSkeleton />;
  if (detail.isError) return <DataState error onRetry={() => void detail.refetch()} />;
  const card = detail.data!;
  const op = wo.data?.operations.find((o) => Number((o as { id?: number }).id) === card.operation);

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ["job-cards"] });
    void client.invalidateQueries({ queryKey: ["work-orders"] });
  };

  const canExecute = can("job_card.execute");
  const canStart = ["READY", "PAUSED"].includes(card.status) && canExecute;
  const canPause = card.status === "RUNNING" && canExecute;
  const canComplete = ["RUNNING", "PAUSED"].includes(card.status) && canExecute;
  const canAssign = card.status !== "RUNNING" && canExecute;
  const canRecordOutput = ["RUNNING", "PAUSED"].includes(card.status) && can("output.record");

  const machineOptions = (refs.data?.machines ?? []).filter(
    (m) => m.is_active && m.work_centre === op?.work_centre && !["BREAKDOWN", "MAINTENANCE", "RETIRED"].includes(String(m.status)),
  );
  const operatorOptions = (refs.data?.operators ?? []).filter(
    (o) => o.is_active && Array.isArray(o.skills) && (o.skills as number[]).includes(Number(op?.work_centre)),
  );

  const startAssignEdit = () => {
    setAssignMachine(card.machine ?? "");
    setAssignOperators(card.operators);
    setAssignShift(card.shift ?? "");
    setAssignError(null);
    setAssigning(true);
  };

  const saveAssignment = async () => {
    setAssignBusy(true);
    setAssignError(null);
    try {
      await jobCardApi.assign(
        card.id,
        { version: card.version, machine: assignMachine === "" ? null : Number(assignMachine), operators: assignOperators, shift: assignShift === "" ? null : Number(assignShift) },
        crypto.randomUUID(),
      );
      invalidate();
      await detail.refetch();
      setAssigning(false);
      toast({ title: "Assignment saved" });
    } catch (cause) {
      setAssignError(cause as Error);
    } finally {
      setAssignBusy(false);
    }
  };

  const start = async () => {
    setBusyAction(true);
    try {
      await jobCardApi.start(card.id, { version: card.version }, crypto.randomUUID());
      invalidate();
      await detail.refetch();
      toast({ title: "Job card started" });
    } catch (cause) {
      toast({ title: "Couldn't start", description: (cause as Error).message, tone: "error" });
    } finally {
      setBusyAction(false);
    }
  };
  const resume = async () => {
    setBusyAction(true);
    try {
      await jobCardApi.resume(card.id, { version: card.version }, crypto.randomUUID());
      invalidate();
      await detail.refetch();
      toast({ title: "Job card resumed" });
    } catch (cause) {
      toast({ title: "Couldn't resume", description: (cause as Error).message, tone: "error" });
    } finally {
      setBusyAction(false);
    }
  };
  const complete = async () => {
    if (!window.confirm("Complete this job card?")) return;
    setBusyAction(true);
    try {
      await jobCardApi.complete(card.id, { version: card.version }, crypto.randomUUID());
      invalidate();
      await detail.refetch();
      toast({ title: "Job card completed" });
    } catch (cause) {
      toast({ title: "Couldn't complete", description: (cause as Error).message, tone: "error" });
    } finally {
      setBusyAction(false);
    }
  };

  // Flow-limit hint: first operation's limit is WO qty × (1 + overrun%); the overrun default
  // (PRODUCTION_OVERRUN_PCT, default 2%) isn't exposed by any endpoint, so it's hardcoded here
  // as a hint only — the backend's own check in record_output is authoritative either way.
  const isFirstOp = op && wo.data && op.sequence === Math.min(...wo.data.operations.map((o) => o.sequence));
  const alreadyRecorded = (outputs.data ?? []).reduce((s, o) => s + Number(o.good_base) + Number(o.rejected_base) + Number(o.scrap_base), 0);
  const maxOutput = isFirstOp && wo.data ? Number(wo.data.qty_base) * 1.02 - alreadyRecorded : null;

  const lastSequence = wo.data ? Math.max(...wo.data.operations.map((o) => o.sequence)) : null;
  const isLastOp = op && lastSequence !== null && op.sequence === lastSequence;
  const goodAtLastOp = isLastOp ? (outputs.data ?? []).reduce((s, o) => s + Number(o.good_base), 0) : 0;

  const materialLines = (materials.data?.lines ?? []).filter(
    (l) => l.operation_sequence === (op?.sequence ?? null) || (l.operation_sequence === null && isFirstOp),
  );

  return (
    <section className="space-y-5">
      <a href="#production/job-cards" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <ArrowLeft size={14} /> Back to Job Cards
      </a>

      <div className="dashboard-card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold">{card.number}</h2>
          <StatusBadge label={card.status} tone={JC_STATUS_TONE[card.status] ?? "muted"} />
          {wo.data && (
            <a href={`#production/work-orders/${wo.data.id}`} className="text-sm text-primary underline-offset-4 hover:underline">
              {wo.data.number}
            </a>
          )}
          <span className="text-sm text-muted-foreground">
            Op {op?.sequence ?? "—"} {op?.name ?? ""} · {refs.data?.workCentres.find((w) => w.id === op?.work_centre)?.name ?? ""}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {canStart && <Button disabled={busyAction} onClick={() => void (card.status === "PAUSED" ? resume() : start())}>{card.status === "PAUSED" ? "Resume" : "Start"}</Button>}
          {canPause && <Button variant="outline" onClick={() => setDialog("pause")}>Pause</Button>}
          {canComplete && <Button variant="outline" disabled={busyAction} onClick={() => void complete()}>Complete</Button>}
          <Button variant="outline" onClick={() => go(`production/shop-floor?job=${card.id}`)}>
            <Tablet size={14} className="mr-1" /> Open in shop-floor view
          </Button>
        </div>
      </div>

      {card.status === "PAUSED" && card.hold_reason && (
        <Banner tone="warning" title="On hold">{card.hold_reason}</Banner>
      )}
      {isLastOp && goodAtLastOp > 0 && (
        <p className="text-sm text-muted-foreground">{goodAtLastOp} pending final QC.</p>
      )}

      <div className="dashboard-card space-y-4 p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Assignment</h3>
          {canAssign && !assigning && <Button size="sm" variant="outline" onClick={startAssignEdit}>Edit</Button>}
        </div>
        {!assigning ? (
          <div className="grid gap-3 text-sm sm:grid-cols-3">
            <p>Machine: {card.machine ? refs.data?.machines.find((m) => m.id === card.machine)?.name ?? card.machine : "—"}</p>
            <p>Operators: {card.operators.length ? card.operators.map((id) => refs.data?.operators.find((o) => o.id === id)?.full_name ?? id).join(", ") : "—"}</p>
            <p>Shift: {card.shift ? refs.data?.shifts.find((s) => s.id === card.shift)?.name ?? card.shift : "—"}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {assignError && <RequestErrorBanner error={assignError} />}
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm">Machine
                <select className="q-input mt-1 w-full" value={assignMachine} onChange={(e) => setAssignMachine(e.target.value ? Number(e.target.value) : "")}>
                  <option value="">None</option>
                  {machineOptions.map((m) => <option key={m.id} value={m.id}>{m.code ?? ""} · {m.name ?? ""}</option>)}
                </select>
              </label>
              <label className="text-sm">Operators
                <select
                  className="q-input mt-1 w-full"
                  multiple
                  value={assignOperators.map(String)}
                  onChange={(e) => setAssignOperators(Array.from(e.target.selectedOptions).map((o) => Number(o.value)))}
                >
                  {operatorOptions.map((o) => <option key={o.id} value={o.id}>{(o.employee_code as string) ?? ""} · {(o.full_name as string) ?? ""}</option>)}
                </select>
              </label>
              <label className="text-sm">Shift
                <select className="q-input mt-1 w-full" value={assignShift} onChange={(e) => setAssignShift(e.target.value ? Number(e.target.value) : "")}>
                  <option value="">None</option>
                  {refs.data?.shifts.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.code ?? ""} · {s.name ?? ""}</option>)}
                </select>
              </label>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setAssigning(false)} disabled={assignBusy}>Cancel</Button>
              <Button size="sm" onClick={() => void saveAssignment()} disabled={assignBusy}>{assignBusy ? "Saving…" : "Save"}</Button>
            </div>
          </div>
        )}
      </div>

      <div className="dashboard-card space-y-4 p-4 sm:p-6">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Output</h3>
          {canRecordOutput && <Button size="sm" onClick={() => setDialog("output")}>Record output</Button>}
        </div>
        {maxOutput !== null && <p className="text-sm text-muted-foreground">Max you can record now: {Math.max(maxOutput, 0).toFixed(2)}</p>}
        {(() => {
          const pendingRejected = (outputs.data ?? []).reduce(
            (sum, o) => (o.is_correction ? sum : sum + Math.max(0, Number(o.rejected_base) - Number(o.rejected_disposed_base))),
            0,
          );
          return pendingRejected > 0 ? (
            <a href={`#production/rejections?job_card=${id}`} className="inline-flex items-center gap-1 text-sm font-medium text-accent underline-offset-4 hover:underline">
              {pendingRejected} rejected awaiting decision
            </a>
          ) : null;
        })()}
        {outputs.isPending ? (
          <CardSkeleton />
        ) : !outputs.data?.length ? (
          <DataState title="No output recorded yet." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="p-2">Time</th>
                  <th className="p-2">Shift</th>
                  <th className="p-2">Good</th>
                  <th className="p-2">Rejected</th>
                  <th className="p-2">Scrap</th>
                  <th className="p-2">Reasons</th>
                  <th className="p-2">Note</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {outputs.data.map((o) => (
                  <tr key={o.id} className={o.is_correction ? "border-b border-border bg-muted/30 text-muted-foreground" : "border-b border-border"}>
                    <td className="p-2">{new Date(o.at).toLocaleString("en-AE", { timeZone: "Asia/Dubai" })}</td>
                    <td className="p-2">{o.shift ? refs.data?.shifts.find((s) => s.id === o.shift)?.name ?? o.shift : "—"}</td>
                    <td className="p-2">{o.good_base}</td>
                    <td className="p-2">{o.rejected_base}</td>
                    <td className="p-2">{o.scrap_base}</td>
                    <td className="p-2">
                      {[o.rejected_reason, o.scrap_reason].filter(Boolean).map((rid) => rejectionReasons.data?.find((r) => r.id === rid)?.name ?? scrapReasons.data?.find((r) => r.id === rid)?.name ?? rid).join(", ") || "—"}
                    </td>
                    <td className="p-2">{o.note || "—"}{o.is_correction ? " (correction)" : ""}</td>
                    <td className="p-2">
                      {!o.is_correction && canRecordOutput && (
                        <Button size="sm" variant="outline" onClick={() => setCorrecting(o)}>Correction</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="dashboard-card space-y-3 p-4 sm:p-6">
        <h3 className="font-semibold">Time log</h3>
        {!card.time_logs.length ? (
          <DataState title="No time logged yet." />
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="p-2">Started</th>
                <th className="p-2">Ended</th>
                <th className="p-2">Duration</th>
              </tr>
            </thead>
            <tbody>
              {card.time_logs.map((log) => {
                const end = log.ended_at ? new Date(log.ended_at).getTime() : now;
                const minutes = Math.round((end - new Date(log.started_at).getTime()) / 60000);
                return (
                  <tr key={log.id} className="border-b border-border">
                    <td className="p-2">{new Date(log.started_at).toLocaleString("en-AE", { timeZone: "Asia/Dubai" })}</td>
                    <td className="p-2">{log.ended_at ? new Date(log.ended_at).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "Running…"}</td>
                    <td className="p-2">{minutes} min</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {op?.planned_start && op?.planned_end && (
          <p className="text-sm text-muted-foreground">
            Planned run time: {Math.round((new Date(op.planned_end).getTime() - new Date(op.planned_start).getTime()) / 60000)} min
          </p>
        )}
      </div>

      <div className="dashboard-card space-y-3 p-4 sm:p-6">
        <h3 className="font-semibold">Materials for this operation</h3>
        {!materials.data ? (
          <DataState title="No material request yet for this work order." />
        ) : !materialLines.length ? (
          <DataState title="No material lines are tied to this operation." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="p-2">Item</th>
                  <th className="p-2">Required</th>
                  <th className="p-2">Issued</th>
                  <th className="p-2">Consumed</th>
                </tr>
              </thead>
              <tbody>
                {materialLines.map((line) => {
                  const uomCode = refs.data?.uoms.find((u) => u.id === line.uom)?.code ?? "";
                  return (
                    <tr key={line.id} className="border-b border-border">
                      <td className="p-2">{refs.data?.items.find((i) => i.id === line.item)?.code ?? `Item ${line.item}`}</td>
                      <td className="p-2">{line.required_base} {uomCode}</td>
                      <td className="p-2">{line.issued_base} {uomCode}</td>
                      <td className="p-2">{line.consumed_base} {uomCode}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <a href={`#production/material-requests/${materials.data.id}`} className="mt-2 inline-block text-sm text-primary underline-offset-4 hover:underline">
              View material request {materials.data.number}
            </a>
          </div>
        )}
      </div>

      {dialog === "pause" && (
        <PauseDialog
          card={card}
          reasons={pauseReasons.data ?? []}
          onClose={() => setDialog(null)}
          onPaused={() => { setDialog(null); invalidate(); void detail.refetch(); }}
        />
      )}
      {dialog === "output" && (
        <RecordOutputDialog
          card={card}
          max={maxOutput !== null ? Math.max(maxOutput, 0) : null}
          rejectionReasons={rejectionReasons.data ?? []}
          scrapReasons={scrapReasons.data ?? []}
          onClose={() => setDialog(null)}
          onRecorded={() => { setDialog(null); invalidate(); void detail.refetch(); void outputs.refetch(); }}
        />
      )}
      {correcting && (
        <CorrectionDialog
          output={correcting}
          onClose={() => setCorrecting(null)}
          onCorrected={() => { setCorrecting(null); void outputs.refetch(); }}
        />
      )}
    </section>
  );
}
