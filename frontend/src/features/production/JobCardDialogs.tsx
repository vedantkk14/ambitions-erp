import { useRef, useState } from "react";
import { Modal } from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { toast } from "../../components/ui/toast";
import { ApiError } from "../../shared/auth/api";
import { jobCardApi, productionOutputApi } from "./api/jobCards";
import { RequestErrorBanner } from "./RequestErrorBanner";
import type { JobCard, ProductionOutput } from "./types";

export interface ReasonCodeOption { id: number; code?: string; name?: string; category?: string }

/** Pause reason: DOWNTIME or HOLD only (`pause_job_card` rejects any other category).
 * A DOWNTIME reason drives the machine to BREAKDOWN server-side (`set_machine_status`). */
export function PauseDialog({ card, reasons, onClose, onPaused }: {
  card: JobCard;
  reasons: ReasonCodeOption[];
  onClose: () => void;
  onPaused: () => void;
}) {
  const [reasonCode, setReasonCode] = useState<number | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);
  const selected = reasons.find((r) => r.id === reasonCode);
  const isBreakdown = selected?.category === "DOWNTIME";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyRef.current || !reasonCode) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await jobCardApi.pause(card.id, { version: card.version, reason_code: Number(reasonCode), note }, crypto.randomUUID());
      toast({ title: "Job card paused" });
      onPaused();
    } catch (cause) {
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onOpenChange={(open) => { if (!open) onClose(); }} title="Pause job card">
      <form className="space-y-4" onSubmit={(e) => void submit(e)}>
        {error && <RequestErrorBanner error={error} />}
        <label className="block text-sm">
          <span className="font-medium">Reason *</span>
          <select className="q-input mt-1 w-full" value={reasonCode} onChange={(e) => setReasonCode(e.target.value ? Number(e.target.value) : "")}>
            <option value="">Select a reason…</option>
            {reasons.map((r) => <option key={r.id} value={r.id}>{r.code ?? ""} · {r.name ?? ""} ({r.category})</option>)}
          </select>
        </label>
        {isBreakdown && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            This is a downtime reason — the machine will be marked Breakdown.
          </p>
        )}
        <label className="block text-sm">
          <span className="font-medium">Note</span>
          <textarea className="q-input mt-1 w-full" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="flex gap-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy || !reasonCode}>{busy ? "Pausing…" : "Pause"}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Record output (good/rejected/scrap). `max` is the flow limit computed by the caller
 * (previous operation's good, or WO qty × overrun for the first operation) minus what's
 * already recorded here — a live hint only; the backend re-checks and returns `flow_limit_exceeded`
 * with the authoritative numbers if this estimate is stale. */
export function RecordOutputDialog({
  card, max, rejectionReasons, scrapReasons, onClose, onRecorded,
}: {
  card: JobCard;
  max: number | null;
  rejectionReasons: ReasonCodeOption[];
  scrapReasons: ReasonCodeOption[];
  onClose: () => void;
  onRecorded: () => void;
}) {
  const [good, setGood] = useState("");
  const [rejected, setRejected] = useState("");
  const [scrap, setScrap] = useState("");
  const [rejectedReason, setRejectedReason] = useState<number | "">("");
  const [scrapReason, setScrapReason] = useState<number | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);
  const total = (Number(good) || 0) + (Number(rejected) || 0) + (Number(scrap) || 0);
  const overMax = max !== null && total > max;
  const needsRejectedReason = Number(rejected) > 0 && !rejectedReason;
  const needsScrapReason = Number(scrap) > 0 && !scrapReason;
  const valid = total > 0 && !needsRejectedReason && !needsScrapReason;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyRef.current || !valid) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await jobCardApi.recordOutput(
        card.id,
        {
          version: card.version,
          good: good || "0",
          rejected: rejected || "0",
          scrap: scrap || "0",
          rejected_reason: rejectedReason ? Number(rejectedReason) : undefined,
          scrap_reason: scrapReason ? Number(scrapReason) : undefined,
          note,
        },
        crypto.randomUUID(),
      );
      toast({ title: "Output recorded" });
      onRecorded();
    } catch (cause) {
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onOpenChange={(open) => { if (!open) onClose(); }} title="Record output" side>
      <form className="space-y-4" onSubmit={(e) => void submit(e)}>
        {error && <RequestErrorBanner error={error} />}
        {max !== null && (
          <p className="text-sm text-muted-foreground">Max you can record: <strong>{max}</strong></p>
        )}
        <div className="grid grid-cols-3 gap-3">
          <label className="text-sm">Good
            <input className="q-input mt-1 w-full" type="number" min="0" step="0.0001" value={good} onChange={(e) => setGood(e.target.value)} />
          </label>
          <label className="text-sm">Rejected
            <input className="q-input mt-1 w-full" type="number" min="0" step="0.0001" value={rejected} onChange={(e) => setRejected(e.target.value)} />
          </label>
          <label className="text-sm">Scrap
            <input className="q-input mt-1 w-full" type="number" min="0" step="0.0001" value={scrap} onChange={(e) => setScrap(e.target.value)} />
          </label>
        </div>
        {overMax && <p className="q-error">This exceeds the flow limit for this operation.</p>}
        {Number(rejected) > 0 && (
          <label className="block text-sm">
            <span className="font-medium">Rejection reason *</span>
            <select className="q-input mt-1 w-full" value={rejectedReason} onChange={(e) => setRejectedReason(e.target.value ? Number(e.target.value) : "")}>
              <option value="">Select a reason…</option>
              {rejectionReasons.map((r) => <option key={r.id} value={r.id}>{r.code ?? ""} · {r.name ?? ""}</option>)}
            </select>
          </label>
        )}
        {Number(scrap) > 0 && (
          <label className="block text-sm">
            <span className="font-medium">Scrap reason *</span>
            <select className="q-input mt-1 w-full" value={scrapReason} onChange={(e) => setScrapReason(e.target.value ? Number(e.target.value) : "")}>
              <option value="">Select a reason…</option>
              {scrapReasons.map((r) => <option key={r.id} value={r.id}>{r.code ?? ""} · {r.name ?? ""}</option>)}
            </select>
          </label>
        )}
        <label className="block text-sm">
          <span className="font-medium">Note</span>
          <textarea className="q-input mt-1 w-full" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="flex gap-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy || !valid}>{busy ? "Recording…" : "Record"}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Records a negative correction entry; never edits or deletes the original (`correct_output`). */
export function CorrectionDialog({ output, onClose, onCorrected }: {
  output: ProductionOutput;
  onClose: () => void;
  onCorrected: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyRef.current) return;
    if (!reason.trim()) {
      setError(new ApiError(400, "A reason is required.", "validation_error", { reason: ["A reason is required."] }));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await productionOutputApi.correct(output.id, { version: output.version, reason }, crypto.randomUUID());
      toast({ title: "Correction recorded" });
      onCorrected();
    } catch (cause) {
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onOpenChange={(open) => { if (!open) onClose(); }} title="Correct output entry">
      <form className="space-y-4" onSubmit={(e) => void submit(e)}>
        {error && <RequestErrorBanner error={error} />}
        <p className="text-sm text-muted-foreground">
          Good {output.good_base} · Rejected {output.rejected_base} · Scrap {output.scrap_base} recorded {new Date(output.at).toLocaleString("en-AE", { timeZone: "Asia/Dubai" })}.
          This posts a reversing entry; the original is never edited or deleted.
        </p>
        <label className="block text-sm">
          <span className="font-medium">Reason *</span>
          <textarea className="q-input mt-1 w-full" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className="flex gap-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? "Recording…" : "Record correction"}</Button>
        </div>
      </form>
    </Modal>
  );
}
