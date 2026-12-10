import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { StatusBadge, Banner, type BadgeTone } from "../../components/sales/ui";
import { toast } from "../../components/ui/toast";
import { itemApi } from "../../api/items";
import { masterApi } from "../../api/masters";
import { engineeringApi } from "./api/engineering";
import { workOrderApi } from "./api/workOrders";
import { qcApi } from "./api/qc";
import { RequestErrorBanner } from "./RequestErrorBanner";
import { useProductionPermissions } from "./useProductionPermissions";
import type { ReasonCodeOption } from "./RejectionDialogs";

const INSPECTION_TONE: Record<string, BadgeTone> = { DRAFT: "amber", COMPLETED: "green", CANCELLED: "outline" };

function useReferences(itemId: number | undefined) {
  return useQuery({
    queryKey: ["qc", "inspection-refs"],
    enabled: itemId !== undefined,
    queryFn: async () => {
      const [items, uoms, scrapReasons, locations] = await Promise.all([
        itemApi.list(),
        masterApi.list("uoms"),
        engineeringApi.list("reason-codes", { category: "SCRAP" }),
        masterApi.list("locations"),
      ]);
      return { items, uoms, scrapReasons: scrapReasons as ReasonCodeOption[], locations };
    },
  });
}

export function QCInspectionPage({ id }: { id: number }) {
  const { can } = useProductionPermissions();
  const client = useQueryClient();
  const detail = useQuery({ queryKey: ["qc", "inspection", id], queryFn: () => qcApi.detail(id) });
  const wo = useQuery({
    queryKey: ["qc", "inspection-wo", detail.data?.work_order],
    enabled: detail.data !== undefined,
    queryFn: () => workOrderApi.detail(detail.data!.work_order),
  });
  const refs = useReferences(wo.data?.item);

  const [results, setResults] = useState<Record<number, { value: string; passed: boolean | null }>>({});
  const [accepted, setAccepted] = useState("");
  const [rework, setRework] = useState("");
  const [scrap, setScrap] = useState("");
  const [reworkOp, setReworkOp] = useState<number | "">("");
  const [scrapReason, setScrapReason] = useState<number | "">("");
  const [location, setLocation] = useState<number | "">("");
  const [override, setOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  if (detail.isPending) return <CardSkeleton />;
  if (detail.isError) return <DataState error onRetry={() => void detail.refetch()} />;
  const row = detail.data!;

  const itemLabel = refs.data && wo.data ? refs.data.items.find((i) => i.id === wo.data!.item) : undefined;
  const uom = refs.data && wo.data ? refs.data.uoms.find((u) => u.id === wo.data!.uom) : undefined;
  const readOnly = row.status !== "DRAFT";

  const resultFor = (resultId: number) => results[resultId] ?? { value: "", passed: null };
  const setResult = (resultId: number, patch: Partial<{ value: string; passed: boolean | null }>) =>
    setResults((prev) => ({ ...prev, [resultId]: { ...resultFor(resultId), ...patch } }));

  const failedMandatory = row.results.some((r) => {
    const live = resultFor(r.id);
    const passed = live.passed !== null ? live.passed : r.passed;
    return r.parameter_detail.mandatory && passed === false;
  });
  const canOverride = can("qc.override");
  const acceptedLocked = failedMandatory && !(canOverride && override);

  const acceptedN = acceptedLocked ? 0 : Number(accepted) || 0;
  const reworkN = Number(rework) || 0;
  const scrapN = Number(scrap) || 0;
  const total = acceptedN + reworkN + scrapN;
  const qtyBase = Number(row.qty_base);
  const splitMatches = Math.abs(total - qtyBase) < 1e-9;
  const needsReworkOp = reworkN > 0 && !reworkOp;
  const needsScrapReason = scrapN > 0 && !scrapReason;
  const needsOverrideReason = failedMandatory && canOverride && override && !overrideReason.trim();
  const allChecklistAnswered = row.results.every((r) => resultFor(r.id).passed !== null || r.passed !== null);
  const canReview = splitMatches && !needsReworkOp && !needsScrapReason && !needsOverrideReason && allChecklistAnswered;

  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ["qc"] });
    void client.invalidateQueries({ queryKey: ["work-orders"] });
    void client.invalidateQueries({ queryKey: ["production-requests"] });
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await qcApi.complete(
        row.id,
        {
          version: row.version,
          results: row.results.map((r) => {
            const live = resultFor(r.id);
            return { result_id: r.id, value: live.value || r.value, passed: live.passed !== null ? live.passed : !!r.passed };
          }),
          accepted: String(acceptedN),
          rework: String(reworkN),
          scrap: String(scrapN),
          rework_operation: reworkN > 0 ? Number(reworkOp) : undefined,
          scrap_reason: scrapN > 0 ? Number(scrapReason) : undefined,
          override_reason: failedMandatory && canOverride && override ? overrideReason : undefined,
          location: location ? Number(location) : undefined,
        },
        crypto.randomUUID(),
      );
      toast({
        title: "Inspection completed",
        description: [
          acceptedN > 0 ? `${acceptedN} accepted into finished goods (batch number not shown by the API)` : null,
          reworkN > 0 ? `${reworkN} sent to rework` : null,
          scrapN > 0 ? `${scrapN} scrapped` : null,
        ].filter(Boolean).join(" · "),
        action: reworkN > 0 ? { label: "View job cards", href: "#production/job-cards" } : undefined,
      });
      invalidate();
      await detail.refetch();
    } catch (cause) {
      setError(cause as Error);
      setStep("form");
    } finally {
      setBusy(false);
    }
  };

  const reworkOpRow = useMemo(() => wo.data?.operations.find((op) => Number((op as { id?: number }).id) === reworkOp), [wo.data, reworkOp]);

  return (
    <section className="space-y-5">
      <a href="#production/qc" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        <ArrowLeft size={14} /> Back to QC Queue
      </a>

      <div className="dashboard-card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold">{row.number}</h2>
          <StatusBadge label={row.status} tone={INSPECTION_TONE[row.status] ?? "muted"} />
          {wo.data && (
            <a href={`#production/work-orders/${wo.data.id}`} className="text-sm text-primary underline-offset-4 hover:underline">{wo.data.number}</a>
          )}
          <span className="text-sm text-muted-foreground">
            {itemLabel ? `${itemLabel.code} · ${itemLabel.name}` : ""} · Inspecting {row.qty_base} {uom?.code ?? ""}
          </span>
        </div>
      </div>

      {readOnly ? (
        <div className="dashboard-card space-y-3 p-4 sm:p-6">
          <h3 className="font-semibold">Result</h3>
          <p className="text-sm">Accepted {row.accepted_base} · Rework {row.rework_base} · Scrap {row.scrap_base}</p>
          {row.override_reason && <p className="text-sm text-red-700">Override reason: {row.override_reason}</p>}
          <p className="text-xs text-muted-foreground">The API doesn't expose the finished-goods batch number created for this inspection.</p>
          {row.results.length > 0 && (
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-border"><th className="p-2">Parameter</th><th className="p-2">Value</th><th className="p-2">Result</th></tr></thead>
              <tbody>
                {row.results.map((r) => (
                  <tr key={r.id} className="border-b border-border">
                    <td className="p-2">{r.parameter_detail.parameter}{r.parameter_detail.mandatory ? " *" : ""}</td>
                    <td className="p-2">{r.value || "—"}</td>
                    <td className={r.passed === false ? "p-2 font-medium text-red-700" : "p-2"}>{r.passed === null ? "—" : r.passed ? "Pass" : "Fail"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : step === "form" ? (
        <>
          {error && <RequestErrorBanner error={error} />}
          <div className="dashboard-card space-y-4 p-4 sm:p-6">
            <h3 className="font-semibold">Checklist</h3>
            {row.results.length === 0 ? (
              <DataState title="No checklist for this item. Go directly to the accept / rework / scrap split below." />
            ) : (
              <div className="space-y-3">
                {row.results.map((r) => {
                  const live = resultFor(r.id);
                  const passed = live.passed !== null ? live.passed : r.passed;
                  return (
                    <div key={r.id} className={passed === false && r.parameter_detail.mandatory ? "rounded-lg border border-red-400 bg-red-50 p-3" : "rounded-lg border border-border p-3"}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-medium">
                          {r.parameter_detail.parameter}{r.parameter_detail.mandatory ? <span className="ml-1 text-red-700">*mandatory</span> : null}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {r.parameter_detail.method}
                          {(r.parameter_detail.min_value || r.parameter_detail.max_value) && ` · range ${r.parameter_detail.min_value ?? "–"} to ${r.parameter_detail.max_value ?? "–"} ${r.parameter_detail.unit}`}
                        </p>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-3">
                        <input
                          className="q-input !w-auto min-w-[8rem]"
                          placeholder="Measured value"
                          value={live.value || r.value}
                          onChange={(e) => {
                            const v = e.target.value;
                            let autoPassed: boolean | null = live.passed;
                            if (r.parameter_detail.min_value || r.parameter_detail.max_value) {
                              const num = Number(v);
                              const min = r.parameter_detail.min_value ? Number(r.parameter_detail.min_value) : -Infinity;
                              const max = r.parameter_detail.max_value ? Number(r.parameter_detail.max_value) : Infinity;
                              autoPassed = Number.isFinite(num) && v !== "" ? num >= min && num <= max : null;
                            }
                            setResult(r.id, { value: v, passed: autoPassed });
                          }}
                        />
                        <Button type="button" size="sm" variant={passed === true ? "default" : "outline"} onClick={() => setResult(r.id, { passed: true })}>Pass</Button>
                        <Button type="button" size="sm" variant={passed === false ? "default" : "outline"} onClick={() => setResult(r.id, { passed: false })}>Fail</Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {failedMandatory && (
            <Banner tone="warning" title="A mandatory parameter failed">
              <p>Accepted quantity is locked at 0{canOverride ? " unless you override with a reason." : "."}</p>
              {canOverride && (
                <label className="mt-2 flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
                  Override and allow acceptance
                </label>
              )}
              {override && (
                <textarea
                  className="q-input mt-2 w-full border-red-400"
                  rows={2}
                  placeholder="Reason for override (required)"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                />
              )}
            </Banner>
          )}

          <div className="dashboard-card space-y-4 p-4 sm:p-6">
            <h3 className="font-semibold">Result split</h3>
            <p className="text-sm text-muted-foreground">Accepted + rework + scrap must equal the inspected qty ({qtyBase}).</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm">Accepted
                <input className="q-input mt-1 w-full" type="number" min="0" step="0.0001" value={acceptedLocked ? "0" : accepted} disabled={acceptedLocked} onChange={(e) => setAccepted(e.target.value)} />
              </label>
              <label className="text-sm">Rework
                <input className="q-input mt-1 w-full" type="number" min="0" step="0.0001" value={rework} onChange={(e) => setRework(e.target.value)} />
              </label>
              <label className="text-sm">Scrap
                <input className="q-input mt-1 w-full" type="number" min="0" step="0.0001" value={scrap} onChange={(e) => setScrap(e.target.value)} />
              </label>
            </div>
            {!splitMatches && <p className="q-error">Accepted + rework + scrap ({total}) must equal {qtyBase}.</p>}

            {reworkN > 0 && (
              <label className="block text-sm">
                <span className="font-medium">Operation to redo *</span>
                <select className="q-input mt-1 w-full" value={reworkOp} onChange={(e) => setReworkOp(e.target.value ? Number(e.target.value) : "")}>
                  <option value="">Select an operation…</option>
                  {wo.data?.operations.map((op) => (
                    <option key={Number((op as { id?: number }).id)} value={Number((op as { id?: number }).id)}>{op.sequence} · {op.name}</option>
                  ))}
                </select>
                {/* The real API (CompleteQCInspectionInput) has no rework-reason field — only
                    rework_operation. A reason picker here would send nowhere, so it's omitted
                    rather than faked; ask backend to add one if an audit trail is needed. */}
              </label>
            )}
            {scrapN > 0 && (
              <label className="block text-sm">
                <span className="font-medium">Scrap reason *</span>
                <select className="q-input mt-1 w-full" value={scrapReason} onChange={(e) => setScrapReason(e.target.value ? Number(e.target.value) : "")}>
                  <option value="">Select a reason…</option>
                  {refs.data?.scrapReasons.map((r) => <option key={r.id} value={r.id}>{r.code ?? ""} · {r.name ?? ""}</option>)}
                </select>
              </label>
            )}
            {(scrapN > 0 || acceptedN > 0) && (
              <label className="block text-sm">
                <span className="font-medium">Location {acceptedN > 0 ? "(finished goods)" : "(scrap source)"}</span>
                <select className="q-input mt-1 w-full" value={location} onChange={(e) => setLocation(e.target.value ? Number(e.target.value) : "")}>
                  <option value="">Default</option>
                  {refs.data?.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
            )}

            <div className="flex gap-3">
              <Button type="button" disabled={!canReview} onClick={() => setStep("confirm")}>Review</Button>
            </div>
          </div>
        </>
      ) : (
        <div className="dashboard-card space-y-4 p-4 sm:p-6">
          {error && <RequestErrorBanner error={error} />}
          <h3 className="font-semibold">Confirm</h3>
          <p>Accept {acceptedN}{reworkN > 0 ? `, rework ${reworkN}${reworkOpRow ? ` at ${reworkOpRow.name}` : ""}` : ""}{scrapN > 0 ? `, scrap ${scrapN}` : ""}?</p>
          {override && <p className="text-red-700">Override: {overrideReason}</p>}
          <div className="flex gap-3">
            <Button type="button" variant="outline" onClick={() => setStep("form")} disabled={busy}>Back</Button>
            <Button type="button" onClick={() => void submit()} disabled={busy}>{busy ? "Saving…" : "Confirm"}</Button>
          </div>
        </div>
      )}
    </section>
  );
}
