import { useRef, useState } from "react";
import { Modal } from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { useProductionLeaveGuard } from "./useProductionLeaveGuard";
import { workOrderApi } from "./api/workOrders";
import { RequestErrorBanner } from "./RequestErrorBanner";
import { ApiError } from "../../shared/auth/api";
import { toast } from "../../components/ui/toast";
import type { ProdWorkOrder } from "./types";

/** New start → confirm. The backend has no reschedule preview, so this calls reschedule
 * directly and shows the resulting schedule; operations already started are left in place. */
export function RescheduleDialog({
  workOrder, requiredBy, onClose, onRescheduled,
}: {
  workOrder: ProdWorkOrder;
  requiredBy: string | null;
  onClose: () => void;
  onRescheduled: (updated: ProdWorkOrder) => void;
}) {
  const [newStart, setNewStart] = useState(workOrder.planned_start ? workOrder.planned_start.slice(0, 16) : "");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);
  const [result, setResult] = useState<ProdWorkOrder | null>(null);
  const dirty = Boolean(newStart) && !result;
  useProductionLeaveGuard(dirty);
  const close = () => {
    if (!busy && (!dirty || window.confirm("Discard unsaved changes?"))) onClose();
  };
  const startedOps = workOrder.operations.filter((op) => op.status && !["PENDING", "READY"].includes(op.status));

  const confirm = async () => {
    if (!newStart || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const updated = await workOrderApi.reschedule(
        workOrder.id,
        { version: workOrder.version, new_start: new Date(newStart).toISOString() },
        crypto.randomUUID(),
      );
      setResult(updated);
      toast({ title: "Work order rescheduled" });
    } catch (cause) {
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const afterRisk = result?.planned_end && requiredBy && new Date(result.planned_end) > new Date(requiredBy);

  return (
    <Modal open onOpenChange={(open) => { if (!open) close(); }} title="Reschedule work order" side>
      <div className="space-y-4">
        {error && <RequestErrorBanner error={error} />}
        {startedOps.length > 0 && (
          <p className="rounded-lg border border-border bg-muted/50 p-3 text-sm text-muted-foreground">
            {startedOps.length} operation{startedOps.length > 1 ? "s" : ""} already started and will not move.
          </p>
        )}
        {!result ? (
          <label className="block text-sm">
            <span className="font-medium">New start *</span>
            <input className="q-input mt-2 w-full" type="datetime-local" value={newStart} onChange={(e) => setNewStart(e.target.value)} />
          </label>
        ) : (
          <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
            <p className="font-medium">New schedule</p>
            <p>
              {result.planned_start ? new Date(result.planned_start).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}
              {" → "}
              {result.planned_end ? new Date(result.planned_end).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}
            </p>
            {afterRisk && <p className="text-accent">Planned end is after the required-by date.</p>}
            {result.operations.map((op) => (
              <p key={op.sequence} className="text-muted-foreground">
                Op {op.sequence} {op.name}: {op.planned_start ? new Date(op.planned_start).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}
                {" → "}
                {op.planned_end ? new Date(op.planned_end).toLocaleString("en-AE", { timeZone: "Asia/Dubai" }) : "—"}
              </p>
            ))}
          </div>
        )}
        <div className="flex gap-3">
          <Button type="button" variant="outline" onClick={close} disabled={busy}>
            {result ? "Close" : "Cancel"}
          </Button>
          {!result && (
            <Button type="button" onClick={() => void confirm()} disabled={!newStart || busy}>
              {busy ? "Rescheduling…" : "Confirm"}
            </Button>
          )}
          {result && (
            <Button type="button" onClick={() => onRescheduled(result)}>Done</Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** Release; if material is short, offers "Release with shortage" only when the caller holds
 * `work_order.release_short` (gated by the caller passing canReleaseShort). */
export function ReleaseDialog({
  workOrder, canReleaseShort, onClose, onReleased,
}: {
  workOrder: ProdWorkOrder;
  canReleaseShort: boolean;
  onClose: () => void;
  onReleased: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);
  const [shortItems, setShortItems] = useState<string[] | null>(null);
  const [shortageReason, setShortageReason] = useState("");

  const run = async (releaseShort: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await workOrderApi.release(
        workOrder.id,
        { version: workOrder.version, release_short: releaseShort, reason: releaseShort ? shortageReason : undefined },
        crypto.randomUUID(),
      );
      toast({ title: releaseShort ? "Released with shortage" : "Work order released" });
      onReleased();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "material_short") {
        const items = Array.isArray((cause.details as { items?: unknown })?.items)
          ? ((cause.details as { items: string[] }).items)
          : [];
        setShortItems(items);
      }
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onOpenChange={(open) => { if (!open) onClose(); }} title="Release work order">
      <div className="space-y-4">
        {error && <RequestErrorBanner error={error} />}
        {shortItems && shortItems.length > 0 && (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
            <p className="font-medium">Material is short for:</p>
            <ul className="mt-1 list-disc pl-5">
              {shortItems.map((code) => <li key={code}>{code}</li>)}
            </ul>
            {canReleaseShort && (
              <label className="mt-3 block text-sm text-red-900">
                <span className="font-medium">Reason to release with shortage *</span>
                <textarea className="q-input mt-1 w-full" rows={2} value={shortageReason} onChange={(e) => setShortageReason(e.target.value)} />
              </label>
            )}
          </div>
        )}
        {!shortItems && <p className="text-sm text-muted-foreground">Release this work order and open its job cards.</p>}
        <div className="flex gap-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          {!shortItems ? (
            <Button type="button" onClick={() => void run(false)} disabled={busy}>{busy ? "Releasing…" : "Release"}</Button>
          ) : canReleaseShort ? (
            <Button type="button" onClick={() => void run(true)} disabled={busy || !shortageReason.trim()}>
              {busy ? "Releasing…" : "Release with shortage"}
            </Button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
