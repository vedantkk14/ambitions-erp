import { useRef, useState } from "react";
import { Modal } from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { toast } from "../../components/ui/toast";
import { ApiError } from "../../shared/auth/api";
import { materialRequestLineApi } from "./api/materialRequests";
import { RequestErrorBanner } from "./RequestErrorBanner";
import type { MaterialRequestLine } from "./types";
import type { MaterialRequestRefs } from "./MaterialRequestPanel";

export function IssueDialog({
  line, refs, canOverIssue, onClose, onIssued,
}: {
  line: MaterialRequestLine;
  refs: MaterialRequestRefs;
  canOverIssue: boolean;
  onClose: () => void;
  onIssued: () => void;
}) {
  const decimals = refs.uomDecimals(line.uom);
  const maxReserved = Number(line.reserved_base) - Number(line.issued_base);
  const [qty, setQty] = useState(maxReserved > 0 ? maxReserved.toFixed(decimals) : "");
  const [location, setLocation] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);
  const overIssuing = Number(qty || 0) > maxReserved;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyRef.current || !qty) return;
    if (overIssuing && !reason.trim()) {
      setError(new ApiError(400, "A reason is required to issue over the reserved quantity.", "validation_error", { reason: ["Required when issuing over the reserved quantity."] }));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await materialRequestLineApi.issue(
        line.id,
        { version: line.version, qty, location: location ? Number(location) : undefined, reason: overIssuing ? reason : undefined },
        crypto.randomUUID(),
      );
      toast({ title: "Material issued" });
      onIssued();
    } catch (cause) {
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onOpenChange={(open) => { if (!open) onClose(); }} title={`Issue ${refs.itemLabel(line.item)}`}>
      <form className="space-y-4" onSubmit={(e) => void submit(e)}>
        {error && <RequestErrorBanner error={error} />}
        <label className="block text-sm">
          <span className="font-medium">Quantity *</span>
          <input
            className="q-input mt-1 w-full"
            type="number"
            step={10 ** -decimals}
            min={0}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
          <span className="mt-1 block text-xs text-muted-foreground">
            max {maxReserved.toFixed(decimals)} {refs.uomCode(line.uom)} reserved
            {canOverIssue ? " · over-issuing is allowed with a reason, within the backend's tolerance" : ""}
          </span>
        </label>
        {refs.locations.length > 0 && (
          <label className="block text-sm">
            <span className="font-medium">From location</span>
            <select className="q-input mt-1 w-full" value={location} onChange={(e) => setLocation(e.target.value)}>
              <option value="">Default</option>
              {refs.locations.map((loc) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
            </select>
          </label>
        )}
        {overIssuing && (
          <label className="block text-sm">
            <span className="font-medium">Reason for over-issue *</span>
            <textarea className="q-input mt-1 w-full" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            {!canOverIssue && (
              <span className="mt-1 block text-xs text-accent">
                You don't have permission to issue over the reserved quantity; the backend will refuse this.
              </span>
            )}
          </label>
        )}
        <div className="flex gap-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy || !qty || Number(qty) <= 0}>{busy ? "Issuing…" : "Issue"}</Button>
        </div>
      </form>
    </Modal>
  );
}

export function ReturnDialog({
  line, refs, onClose, onReturned,
}: {
  line: MaterialRequestLine;
  refs: MaterialRequestRefs;
  onClose: () => void;
  onReturned: () => void;
}) {
  const decimals = refs.uomDecimals(line.uom);
  const maxReturnable = Number(line.issued_base) - Number(line.consumed_base) - Number(line.returned_base);
  const [qty, setQty] = useState(maxReturnable > 0 ? maxReturnable.toFixed(decimals) : "");
  const [location, setLocation] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<Error | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyRef.current || !qty) return;
    if (!reason.trim()) {
      setError(new ApiError(400, "A reason is required.", "validation_error", { reason: ["A reason is required."] }));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await materialRequestLineApi.returnMaterial(
        line.id,
        { version: line.version, qty, location: location ? Number(location) : undefined, reason },
        crypto.randomUUID(),
      );
      toast({ title: "Material returned" });
      onReturned();
    } catch (cause) {
      setError(cause as Error);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onOpenChange={(open) => { if (!open) onClose(); }} title={`Return ${refs.itemLabel(line.item)}`}>
      <form className="space-y-4" onSubmit={(e) => void submit(e)}>
        {error && <RequestErrorBanner error={error} />}
        <label className="block text-sm">
          <span className="font-medium">Quantity *</span>
          <input
            className="q-input mt-1 w-full"
            type="number"
            step={10 ** -decimals}
            min={0}
            max={maxReturnable}
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
          <span className="mt-1 block text-xs text-muted-foreground">max {maxReturnable.toFixed(decimals)} {refs.uomCode(line.uom)} (issued − consumed − returned)</span>
        </label>
        {refs.locations.length > 0 && (
          <label className="block text-sm">
            <span className="font-medium">To location</span>
            <select className="q-input mt-1 w-full" value={location} onChange={(e) => setLocation(e.target.value)}>
              <option value="">Default</option>
              {refs.locations.map((loc) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
            </select>
          </label>
        )}
        <label className="block text-sm">
          <span className="font-medium">Reason *</span>
          <textarea className="q-input mt-1 w-full" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className="flex gap-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy || !qty || Number(qty) <= 0 || Number(qty) > maxReturnable}>{busy ? "Returning…" : "Return"}</Button>
        </div>
      </form>
    </Modal>
  );
}
