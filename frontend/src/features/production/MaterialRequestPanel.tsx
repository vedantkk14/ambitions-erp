import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/ui/button";
import { DataState } from "../../components/ui/async-state";
import { StatusBadge, type BadgeTone } from "../../components/sales/ui";
import { Tip } from "../../components/ui/tooltip";
import { AlertTriangle } from "lucide-react";
import { toast } from "../../components/ui/toast";
import { materialRequestApi, materialRequestLineApi } from "./api/materialRequests";
import { woMaterialRequestApi } from "./api/workOrders";
import { RequestErrorBanner } from "./RequestErrorBanner";
import { IssueDialog, ReturnDialog } from "./MaterialRequestDialogs";
import type { MaterialRequest, MaterialRequestLine } from "./types";

export const MR_STATUS_TONE: Record<string, BadgeTone> = {
  DRAFT: "muted", SUBMITTED: "outline", PARTIALLY_RESERVED: "amber", RESERVED: "blue",
  PARTIALLY_ISSUED: "amber", ISSUED: "green", CLOSED: "muted", CANCELLED: "red",
};
export const LINE_STATUS_TONE: Record<string, BadgeTone> = {
  PENDING: "muted", PARTIAL: "amber", RESERVED: "blue", SHORT: "red",
};

export interface MaterialRequestRefs {
  itemLabel: (id: number) => string;
  uomCode: (id: number) => string;
  uomDecimals: (id: number) => number;
  locations: { id: number; name: string }[];
}

/** The lines table + actions, shared by the standalone Material Request detail page and the
 * Work Order detail page's Materials tab (per spec: "the SAME component"). */
export function MaterialRequestPanel({
  materialRequest, workOrderId, workOrderNumber, refs, can, onChanged,
}: {
  materialRequest: MaterialRequest | null;
  workOrderId: number;
  workOrderNumber?: string;
  refs: MaterialRequestRefs;
  can: (code: string) => boolean;
  onChanged: () => void;
}) {
  const client = useQueryClient();
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const [lineDialog, setLineDialog] = useState<{ mode: "issue" | "return"; line: MaterialRequestLine } | null>(null);
  const [issueAllConfirm, setIssueAllConfirm] = useState(false);

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ["material-requests"] });
    void client.invalidateQueries({ queryKey: ["work-orders"] });
    onChanged();
  };

  const createRequest = async () => {
    setBusy(true);
    setError(null);
    try {
      await woMaterialRequestApi.createForWorkOrder(workOrderId, crypto.randomUUID());
      invalidate();
      toast({ title: "Material request created" });
    } catch (cause) {
      setError(cause as Error);
    } finally {
      setBusy(false);
    }
  };

  const recheck = async () => {
    if (!materialRequest) return;
    setBusy(true);
    setError(null);
    const before = new Map(materialRequest.lines.map((l) => [l.id, { shortage: Number(l.shortage_base), pr: l.purchase_ref }]));
    try {
      const updated = await materialRequestApi.check(materialRequest.id, crypto.randomUUID());
      const fullyReserved = updated.lines.filter((l) => Number(l.shortage_base) <= 0).length;
      const stillShort = updated.lines.filter((l) => Number(l.shortage_base) > 0);
      const newPrs = updated.lines.filter((l) => l.purchase_ref && before.get(l.id)?.pr !== l.purchase_ref);
      const prText = newPrs.map((l) => `${l.purchase_ref} raised for ${refs.itemLabel(l.item)} ${l.shortage_base} ${refs.uomCode(l.uom)}`).join("; ");
      toast({
        title: `${fullyReserved} line${fullyReserved === 1 ? "" : "s"} reserved fully, ${stillShort.length} still short`,
        description: prText || undefined,
      });
      invalidate();
    } catch (cause) {
      setError(cause as Error);
    } finally {
      setBusy(false);
    }
  };

  const issueAllReserved = async () => {
    if (!materialRequest) return;
    setBusy(true);
    setError(null);
    const targets = materialRequest.lines.filter((l) => Number(l.reserved_base) - Number(l.issued_base) > 0);
    const results: { line: MaterialRequestLine; ok: boolean; message?: string }[] = [];
    for (const line of targets) {
      const qty = String(Number(line.reserved_base) - Number(line.issued_base));
      try {
        await materialRequestLineApi.issue(line.id, { version: line.version, qty }, crypto.randomUUID());
        results.push({ line, ok: true });
      } catch (cause) {
        results.push({ line, ok: false, message: (cause as Error).message });
      }
    }
    setIssueAllConfirm(false);
    setBusy(false);
    invalidate();
    const failed = results.filter((r) => !r.ok);
    if (!results.length) {
      toast({ title: "No reserved-but-unissued lines to issue" });
    } else if (!failed.length) {
      toast({ title: `Issued ${results.length} line${results.length === 1 ? "" : "s"}` });
    } else {
      toast({
        title: `Issued ${results.length - failed.length} of ${results.length} lines`,
        description: failed.map((f) => `${refs.itemLabel(f.line.item)}: ${f.message}`).join("; "),
        tone: "error",
      });
    }
  };

  if (!materialRequest) {
    return (
      <div className="space-y-3">
        {error && <RequestErrorBanner error={error} />}
        <DataState title="No material request yet. One is created when this work order is prepared for release." />
        {can("material.request") && (
          <div className="flex justify-center">
            <Button onClick={() => void createRequest()} disabled={busy}>
              {busy ? "Creating…" : "Create material request"}
            </Button>
          </div>
        )}
      </div>
    );
  }

  const mr = materialRequest;
  const canRecheck = can("material.request") && !["CLOSED", "CANCELLED"].includes(mr.status);
  // return_material's permission_map actually requires `material.issue`, the same code as issue
  // (confirmed in apps/production/views.py — not `material.return`); gating on the real code so
  // the button never shows for someone the backend would 403. TODO: ask backend to use a distinct code.
  const canIssueOrReturn = can("material.issue") && !["CLOSED", "CANCELLED"].includes(mr.status);
  const anyIssuable = mr.lines.some((l) => Number(l.reserved_base) - Number(l.issued_base) > 0);

  return (
    <div className="space-y-4">
      {error && <RequestErrorBanner error={error} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{mr.number}</span>
          <StatusBadge label={mr.status.replace(/_/g, " ")} tone={MR_STATUS_TONE[mr.status] ?? "muted"} />
          {workOrderNumber && (
            <a href={`#production/work-orders/${workOrderId}`} className="text-sm text-primary underline-offset-4 hover:underline">
              {workOrderNumber}
            </a>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {canRecheck && <Button size="sm" variant="outline" disabled={busy} onClick={() => void recheck()}>{busy ? "Checking…" : "Re-check stock"}</Button>}
          {canIssueOrReturn && anyIssuable && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setIssueAllConfirm(true)}>Issue all reserved</Button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border">
              <th className="p-2">Item</th>
              <th className="p-2">Op</th>
              <th className="p-2">Required</th>
              <th className="p-2">Reserved</th>
              <th className="p-2">Issued</th>
              <th className="p-2">Returned</th>
              <th className="p-2">Consumed</th>
              <th className="p-2">WIP</th>
              <th className="p-2">Shortage</th>
              <th className="p-2">PR</th>
              <th className="p-2">Status</th>
              <th className="p-2" />
            </tr>
          </thead>
          <tbody>
            {mr.lines.map((line) => {
              const short = Number(line.shortage_base) > 0;
              const decimals = refs.uomDecimals(line.uom);
              const fmt = (v: string) => Number(v).toFixed(decimals);
              const code = refs.uomCode(line.uom);
              return (
                <tr key={line.id} className={short ? "border-b border-border bg-red-50/60" : "border-b border-border"}>
                  <td className="p-2">{refs.itemLabel(line.item)}</td>
                  <td className="p-2">{line.operation_sequence ?? "—"}</td>
                  <td className="p-2">{fmt(line.required_base)} {code}</td>
                  <td className="p-2">{fmt(line.reserved_base)}</td>
                  <td className="p-2">{fmt(line.issued_base)}</td>
                  <td className="p-2">{fmt(line.returned_base)}</td>
                  <td className="p-2">{fmt(line.consumed_base)}</td>
                  <td className="p-2">{fmt(line.wip_base)}</td>
                  <td className="p-2">
                    {short ? (
                      <span className="inline-flex items-center gap-1 font-medium text-red-700">
                        <AlertTriangle size={14} /> {fmt(line.shortage_base)}
                      </span>
                    ) : "—"}
                  </td>
                  <td className="p-2">
                    {short ? (line.purchase_ref ? line.purchase_ref : <Tip label="No purchase request has been raised for this shortage yet"><span className="text-amber-700">No PR yet</span></Tip>) : (line.purchase_ref || "—")}
                  </td>
                  <td className="p-2"><StatusBadge label={line.status} tone={LINE_STATUS_TONE[line.status] ?? "muted"} /></td>
                  <td className="p-2">
                    <div className="flex gap-2">
                      {canIssueOrReturn && Number(line.reserved_base) - Number(line.issued_base) > 0 && (
                        <Button size="sm" variant="outline" onClick={() => setLineDialog({ mode: "issue", line })}>Issue</Button>
                      )}
                      {canIssueOrReturn && Number(line.issued_base) - Number(line.consumed_base) - Number(line.returned_base) > 0 && (
                        <Button size="sm" variant="outline" onClick={() => setLineDialog({ mode: "return", line })}>Return</Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {issueAllConfirm && (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <p>Issue the reserved-but-unissued quantity for every line? This cannot be undone per-line, only returned.</p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setIssueAllConfirm(false)} disabled={busy}>Cancel</Button>
            <Button size="sm" onClick={() => void issueAllReserved()} disabled={busy}>{busy ? "Issuing…" : "Confirm"}</Button>
          </div>
        </div>
      )}

      {lineDialog?.mode === "issue" && (
        <IssueDialog
          line={lineDialog.line}
          refs={refs}
          canOverIssue={can("material.over_issue")}
          onClose={() => setLineDialog(null)}
          onIssued={() => { setLineDialog(null); invalidate(); }}
        />
      )}
      {lineDialog?.mode === "return" && (
        <ReturnDialog
          line={lineDialog.line}
          refs={refs}
          onClose={() => setLineDialog(null)}
          onReturned={() => { setLineDialog(null); invalidate(); }}
        />
      )}
    </div>
  );
}
