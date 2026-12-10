import { useRef, useState } from "react";
import { Modal } from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { toast } from "../../components/ui/toast";
import { productionOutputApi } from "./api/jobCards";
import { RequestErrorBanner } from "./RequestErrorBanner";
import type { ProductionOutput, WorkOrderOperationRow } from "./types";

export interface ReasonCodeOption { id: number; code?: string; name?: string; category?: string }

/** `DisposeInput.reason` is free text on the real API, not a ReasonCode FK (confirmed in
 * output_serializers.py) — this dialog still offers a ReasonCode picker scoped to REWORK/SCRAP
 * (the categories the masters already define) and sends the chosen code's label as that string,
 * so the backend gets a reason it can store even though it has no code FK to attach.
 * `dispose_rejection` only accepts ONE action per call, so splitting into rework + scrap runs the
 * two POSTs sequentially, each with its own Idempotency-Key; if the first succeeds and the second
 * fails, the dialog reports that partial result rather than pretending nothing happened. */
export function DispositionDialog({
  output, pending, operations, defaultOperationId, reworkReasons, scrapReasons, onClose, onDisposed,
}: {
  output: ProductionOutput;
  pending: number;
  operations: WorkOrderOperationRow[];
  /** The operation the rejection was recorded against (the job card's `operation`), used to
   * default the rework-operation picker to "redo where it failed" per the spec. */
  defaultOperationId: number | null;
  reworkReasons: ReasonCodeOption[];
  scrapReasons: ReasonCodeOption[];
  onClose: () => void;
  onDisposed: () => void;
}) {
  const [step, setStep] = useState<"split" | "confirm">("split");
  const [reworkQty, setReworkQty] = useState("");
  const [scrapQty, setScrapQty] = useState("");
  const [reworkOp, setReworkOp] = useState<number | "">(defaultOperationId ?? "");
  const [reworkReason, setReworkReason] = useState<number | "">("");
  const [scrapReason, setScrapReason] = useState<number | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);

  const reworkN = Number(reworkQty) || 0;
  const scrapN = Number(scrapQty) || 0;
  const total = reworkN + scrapN;
  const overPending = total > pending + 1e-9;
  const needsReworkOp = reworkN > 0 && !reworkOp;
  const needsReworkReason = reworkN > 0 && !reworkReason;
  const needsScrapReason = scrapN > 0 && !scrapReason;
  const canProceed = total > 0 && !overPending && !needsReworkOp && !needsReworkReason && !needsScrapReason;

  const reworkOpRow = operations.find((o) => Number((o as { id?: number }).id) === reworkOp);
  const reworkReasonRow = reworkReasons.find((r) => r.id === reworkReason);
  const scrapReasonRow = scrapReasons.find((r) => r.id === scrapReason);

  const submit = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    let version = output.version;
    let reworkDone = false;
    try {
      if (reworkN > 0) {
        await productionOutputApi.dispose(
          output.id,
          {
            version,
            qty: String(reworkN),
            action: "REWORK",
            reason: reworkReasonRow ? `${reworkReasonRow.code ?? ""} ${reworkReasonRow.name ?? ""}`.trim() : "Rework",
            rework_operation: reworkOp ? Number(reworkOp) : undefined,
          },
          crypto.randomUUID(),
        );
        reworkDone = true;
        version += 1;
      }
      if (scrapN > 0) {
        await productionOutputApi.dispose(
          output.id,
          {
            version,
            qty: String(scrapN),
            action: "SCRAP",
            reason: scrapReasonRow ? `${scrapReasonRow.code ?? ""} ${scrapReasonRow.name ?? ""}`.trim() : "Scrap",
          },
          crypto.randomUUID(),
        );
      }
      toast({
        title: "Rejection dispositioned",
        description: [
          reworkN > 0 ? `${reworkN} sent to rework on ${reworkOpRow?.name ?? "the chosen operation"}` : null,
          scrapN > 0 ? `${scrapN} scrapped` : null,
        ].filter(Boolean).join(" · "),
        action: reworkN > 0 ? { label: "View job cards", href: "#production/job-cards" } : undefined,
      });
      onDisposed();
    } catch (cause) {
      if (reworkDone) {
        setError(new Error(`Rework was recorded, but the scrap step failed: ${(cause as Error).message}. Reopen this dialog to finish scrapping the remainder.`));
      } else {
        setError(cause as Error);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onOpenChange={(open) => { if (!open) onClose(); }} title="Disposition rejected output" side>
      <div className="space-y-4">
        {error && <RequestErrorBanner error={error} />}
        <p className="text-sm text-muted-foreground">
          Pending: <strong>{pending}</strong> · Reason: {output.rejected_reason ? "see reason code" : "—"}
        </p>

        {step === "split" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm">Rework qty
                <input className="q-input mt-1 w-full" type="number" min="0" step="0.0001" value={reworkQty} onChange={(e) => setReworkQty(e.target.value)} />
              </label>
              <label className="text-sm">Scrap qty
                <input className="q-input mt-1 w-full" type="number" min="0" step="0.0001" value={scrapQty} onChange={(e) => setScrapQty(e.target.value)} />
              </label>
            </div>
            {overPending && <p className="q-error">Rework + scrap can&rsquo;t exceed the pending qty ({pending}).</p>}

            {reworkN > 0 && (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <label className="block text-sm">
                  <span className="font-medium">Operation to redo *</span>
                  <select className="q-input mt-1 w-full" value={reworkOp} onChange={(e) => setReworkOp(e.target.value ? Number(e.target.value) : "")}>
                    <option value="">Select an operation…</option>
                    {operations.map((o) => (
                      <option key={Number((o as { id?: number }).id)} value={Number((o as { id?: number }).id)}>
                        {o.sequence} · {o.name}
                      </option>
                    ))}
                  </select>
                </label>
                {reworkOp !== "" && <p className="text-sm text-muted-foreground">Creates a rework job card on {reworkOpRow?.name ?? "this operation"}.</p>}
                <label className="block text-sm">
                  <span className="font-medium">Reason *</span>
                  <select className="q-input mt-1 w-full" value={reworkReason} onChange={(e) => setReworkReason(e.target.value ? Number(e.target.value) : "")}>
                    <option value="">Select a reason…</option>
                    {reworkReasons.map((r) => <option key={r.id} value={r.id}>{r.code ?? ""} · {r.name ?? ""}</option>)}
                  </select>
                </label>
              </div>
            )}

            {scrapN > 0 && (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <label className="block text-sm">
                  <span className="font-medium">Reason *</span>
                  <select className="q-input mt-1 w-full" value={scrapReason} onChange={(e) => setScrapReason(e.target.value ? Number(e.target.value) : "")}>
                    <option value="">Select a reason…</option>
                    {scrapReasons.map((r) => <option key={r.id} value={r.id}>{r.code ?? ""} · {r.name ?? ""}</option>)}
                  </select>
                </label>
              </div>
            )}

            <label className="block text-sm">
              <span className="font-medium">Note</span>
              <textarea className="q-input mt-1 w-full" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>

            <div className="flex gap-3">
              <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
              <Button type="button" disabled={!canProceed} onClick={() => setStep("confirm")}>Review</Button>
            </div>
          </>
        )}

        {step === "confirm" && (
          <>
            <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
              {reworkN > 0 && <p>Rework {reworkN} on <strong>{reworkOpRow?.name ?? "chosen operation"}</strong> — {reworkReasonRow?.name ?? ""}</p>}
              {scrapN > 0 && <p>Scrap {scrapN} — {scrapReasonRow?.name ?? ""}</p>}
              {note && <p className="mt-1 text-muted-foreground">Note: {note}</p>}
            </div>
            <div className="flex gap-3">
              <Button type="button" variant="outline" onClick={() => setStep("split")} disabled={busy}>Back</Button>
              <Button type="button" onClick={() => void submit()} disabled={busy}>{busy ? "Saving…" : "Confirm"}</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
