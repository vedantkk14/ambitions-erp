import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Sheet } from "../../components/ui/sheet";
import { Modal } from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { Combobox } from "../../components/ui/combobox";
import { MasterSelect } from "../../components/masters/MasterSelect";
import { DataState } from "../../components/ui/async-state";
import { toast } from "../../components/ui/toast";
import { itemApi, type ItemRecord } from "../../api/items";
import { masterApi } from "../../api/masters";
import { ApiError } from "../../shared/auth/api";
import { setLeaveGuard } from "../../lib/route";
import { useProductionLeaveGuard } from "./useProductionLeaveGuard";
import { requestApi } from "./api/requests";
import { RequestErrorBanner } from "./RequestErrorBanner";
import type { PlanSplitInput, ProdRequestDetail, RequestPriority } from "./types";

function useManufacturedItems() {
  return useQuery({
    queryKey: ["production-requests", "manufactured-items"],
    queryFn: async () => {
      const [items, types] = await Promise.all([itemApi.list(), masterApi.list("item-types")]);
      const producible = new Set(types.filter((t) => t.is_active && t.can_produce === true).map((t) => t.id));
      return items.filter((i) => i.is_active && producible.has(i.item_type));
    },
  });
}

const newRequestSchema = z.object({
  item: z.number({ error: "Choose an item." }).positive("Choose an item."),
  qty: z.string().refine((v) => Number(v) > 0, "Quantity must be greater than zero."),
  uom: z.number({ error: "Choose a UOM." }).positive("Choose a UOM."),
  required_by: z.string().min(1, "Required by date is required."),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]),
  notes: z.string().min(1, "Give a reason for the replenishment request."),
});

/** New MTS (make-to-stock) production request. */
export function NewRequestDrawer({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const items = useManufacturedItems();
  const [item, setItem] = useState<ItemRecord | null>(null);
  const [qty, setQty] = useState("");
  const [uom, setUom] = useState<number | null>(null);
  const [requiredBy, setRequiredBy] = useState("");
  const [priority, setPriority] = useState<RequestPriority>("NORMAL");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);
  const submitKey = useRef(crypto.randomUUID());
  useEffect(() => {
    submitKey.current = crypto.randomUUID();
  }, [item, qty, uom, requiredBy, priority, notes]);
  const dirty = Boolean(item || qty || requiredBy || notes);
  useProductionLeaveGuard(dirty);
  const close = () => {
    if (!busy && (!dirty || window.confirm("Discard unsaved changes?"))) onClose();
  };
  useEffect(() => {
    if (item && uom === null) setUom(item.base_uom);
  }, [item, uom]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyRef.current) return;
    const parsed = newRequestSchema.safeParse({ item: item?.id, qty, uom, required_by: requiredBy, priority, notes });
    if (!parsed.success) {
      setError(new ApiError(400, "Validation failed.", "validation_error", Object.fromEntries(
        parsed.error.issues.map((issue) => [String(issue.path[0] ?? "non_field_errors"), [issue.message]]),
      )));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const row = await requestApi.create(parsed.data, submitKey.current);
      setLeaveGuard(null);
      await client.invalidateQueries({ queryKey: ["production-requests"] });
      toast({ title: "Request created", description: row.number });
      onClose();
      window.location.hash = `production/requests/${row.id}`;
    } catch (cause) {
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Sheet open onOpenChange={(open) => { if (!open) close(); }} title="New MTS request" className="sm:max-w-xl">
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        {error && <RequestErrorBanner error={error} />}
        <fieldset disabled={busy} className="space-y-4">
          <label className="block space-y-2 text-sm">
            <span className="font-medium">Item *</span>
            {items.isError ? (
              <DataState error onRetry={() => void items.refetch()} />
            ) : (
              <Combobox
                id="new-request-item"
                items={items.data ?? []}
                value={item ? String(item.id) : null}
                getKey={(i) => String(i.id)}
                getLabel={(i) => `${i.code} · ${i.name}`}
                onChange={setItem}
                placeholder={items.isPending ? "Loading…" : "Select a manufactured item…"}
                disabled={items.isPending}
              />
            )}
          </label>
          <div className="grid grid-cols-2 gap-4">
            <label className="block space-y-2 text-sm">
              <span className="font-medium">Quantity *</span>
              <input className="q-input w-full" type="number" min="0.0001" step="0.0001" value={qty} onChange={(e) => setQty(e.target.value)} />
            </label>
            <MasterSelect masterKey="uoms" value={uom} onChange={setUom} label="UOM" />
          </div>
          <label className="block space-y-2 text-sm">
            <span className="font-medium">Required by *</span>
            <input className="q-input w-full" type="date" value={requiredBy} onChange={(e) => setRequiredBy(e.target.value)} />
          </label>
          <label className="block space-y-2 text-sm">
            <span className="font-medium">Priority</span>
            <select className="q-input w-full" value={priority} onChange={(e) => setPriority(e.target.value as RequestPriority)}>
              {(["LOW", "NORMAL", "HIGH", "URGENT"] as const).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label className="block space-y-2 text-sm">
            <span className="font-medium">Reason *</span>
            <textarea className="q-input w-full" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Why is this replenishment needed?" />
          </label>
        </fieldset>
        <div className="flex gap-3">
          <Button type="button" variant="outline" onClick={close} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? "Creating…" : "Create request"}</Button>
        </div>
      </form>
    </Sheet>
  );
}

/** Generic reason dialog for hold / cancel / short-close (resume needs no reason). */
export function ReasonDialog({
  open, title, requireReason = true, onClose, onConfirm,
}: {
  open: boolean;
  title: string;
  requireReason?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    if (open) { setReason(""); setError(null); }
  }, [open]);
  useProductionLeaveGuard(open && Boolean(reason));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyRef.current) return;
    if (requireReason && !reason.trim()) {
      setError(new ApiError(400, "A reason is required.", "validation_error", { reason: ["A reason is required."] }));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reason);
    } catch (cause) {
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const close = () => {
    if (!busy && (!reason || window.confirm("Discard unsaved changes?"))) onClose();
  };
  return (
    <Modal open={open} onOpenChange={(next) => { if (!next) close(); }} title={title}>
      <form className="space-y-4" onSubmit={(e) => void submit(e)}>
        {error && <RequestErrorBanner error={error} />}
        {requireReason && (
          <label className="block text-sm">
            <span className="font-medium">Reason *</span>
            <textarea className="q-input mt-2 w-full" rows={3} required value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
        <div className="flex gap-3">
          <Button type="button" variant="outline" onClick={close} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? "Working…" : "Confirm"}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Split the unplanned qty into one or more work orders, with an optional schedule preview. */
export function PlanDialog({ request, onClose, onPlanned }: {
  request: ProdRequestDetail;
  onClose: () => void;
  onPlanned: () => void;
}) {
  const unplanned = Number(request.qty_base) - Number(request.qty_planned_base);
  const [rows, setRows] = useState<PlanSplitInput[]>([{ qty: String(unplanned), planned_start: "" }]);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof requestApi.preview>> | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);
  const dirty = rows.some((r) => r.qty !== String(unplanned) && r.qty !== "") || rows.length > 1;
  useProductionLeaveGuard(dirty);
  const close = () => {
    if (!busy && (!dirty || window.confirm("Discard unsaved changes?"))) onClose();
  };

  const total = rows.reduce((sum, r) => sum + (Number(r.qty) || 0), 0);
  const rowErrors = rows.map((r) => (Number(r.qty) > 0 ? null : "Quantity must be greater than zero."));
  const totalError = total > unplanned ? `Total exceeds the unplanned quantity (${unplanned}).` : null;
  const valid = rowErrors.every((e) => !e) && !totalError && rows.length > 0;

  const addRow = () => setRows((r) => [...r, { qty: "", planned_start: "" }]);
  const removeRow = (index: number) => setRows((r) => r.filter((_, i) => i !== index));
  const updateRow = (index: number, patch: Partial<PlanSplitInput>) =>
    setRows((r) => r.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const runPreview = async () => {
    if (!valid || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await requestApi.preview(request.id, { version: request.version, splits: rows });
      setPreview(result);
    } catch (cause) {
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!valid || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await requestApi.plan(
        request.id,
        { version: request.version, splits: rows, preview_signature: preview?.signature },
        crypto.randomUUID(),
      );
      toast({ title: "Work orders created" });
      onPlanned();
    } catch (cause) {
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onOpenChange={(open) => { if (!open) close(); }} title="Plan production request" side>
      <div className="space-y-4">
        {error && <RequestErrorBanner error={error} />}
        <p className="text-sm text-muted-foreground">Unplanned quantity: <strong>{unplanned}</strong></p>
        <div className="space-y-3">
          {rows.map((row, index) => (
            <div key={index} className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
              <label className="text-sm">
                Qty
                <input className="q-input mt-1 w-32" type="number" min="0.0001" step="0.0001" value={row.qty} onChange={(e) => updateRow(index, { qty: e.target.value })} />
                {rowErrors[index] && <p className="q-error">{rowErrors[index]}</p>}
              </label>
              <label className="text-sm">
                Planned start
                <input className="q-input mt-1" type="datetime-local" value={row.planned_start ?? ""} onChange={(e) => updateRow(index, { planned_start: e.target.value || null })} />
              </label>
              {rows.length > 1 && (
                <Button type="button" size="sm" variant="ghost" onClick={() => removeRow(index)}>Remove</Button>
              )}
            </div>
          ))}
          {totalError && <p className="q-error">{totalError}</p>}
          <Button type="button" size="sm" variant="outline" onClick={addRow}>Add work order</Button>
        </div>
        {preview && (
          <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
            <p className="font-medium">Schedule preview {preview.at_risk && <span className="text-accent">(at risk)</span>}</p>
            {preview.work_orders.map((wo, i) => (
              <div key={i} className="space-y-1 border-t border-border pt-2 first:border-0 first:pt-0">
                <p>Work order {i + 1}: {wo.qty} — {wo.planned_start} → {wo.planned_end}</p>
                {new Date(wo.planned_end) > new Date(request.required_by) && (
                  <p className="text-accent">Planned end is after the required-by date.</p>
                )}
                {wo.operations.map((op) => (
                  <p key={op.sequence} className="text-muted-foreground">
                    Op {op.sequence} {op.name}: machine {op.planned_machine}, {op.planned_start} → {op.planned_end}
                  </p>
                ))}
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-3">
          <Button type="button" variant="outline" onClick={close} disabled={busy}>Cancel</Button>
          <Button type="button" variant="outline" onClick={() => void runPreview()} disabled={!valid || busy}>Preview</Button>
          <Button type="button" onClick={() => void confirm()} disabled={!valid || busy}>{busy ? "Planning…" : "Confirm plan"}</Button>
        </div>
      </div>
    </Modal>
  );
}
