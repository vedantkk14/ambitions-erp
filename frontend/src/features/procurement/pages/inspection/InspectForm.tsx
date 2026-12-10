import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check as Tick } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { isConflict } from "../../api/http";
import { ConfirmDialog } from "../../components/Dialogs";
import { ConflictBanner } from "../../components/DocDetail";
import { DocumentsTab } from "../../components/DocumentsTab";
import { Banner, Field, FormSection } from "../../components/Field";
import { navigate } from "../../hooks/use-route";
import { formatQty } from "../../lib/format";
import { procurementPath } from "../../routes";
import { inspectionApi, type Check, type Inspection } from "./api";
import { t } from "./i18n";

const BIG = "proc-input !min-h-14 !text-2xl font-semibold tabular-nums";
const round = (n: number) => Math.round(n * 1000) / 1000;
const text = (n: number) => (n ? String(n) : "");

const limits = (c: Check) =>
  c.min != null && c.max != null ? t("qc.range", { min: c.min, max: c.max })
    : c.min != null ? t("qc.atLeast", { min: c.min })
    : c.max != null ? t("qc.atMost", { max: c.max }) : "";
const outside = (c: Check, value: string) =>
  value !== "" && ((c.min != null && Number(value) < c.min) || (c.max != null && Number(value) > c.max));

/** One card per received line: measurements, then where the quantity goes. */
export function InspectForm({ inspection, reload }: { inspection: Inspection; reload: () => void }) {
  const qc = useQueryClient();
  const [lines, setLines] = useState(() => inspection.lines.map((l) => ({
    id: l.id, qty_accepted: text(l.qty_accepted), qty_rejected: text(l.qty_rejected), qty_hold: text(l.qty_hold),
    mtc_attached: l.mtc_attached, reason: l.reason,
    values: Object.fromEntries(l.checks.map((c) => [c.parameter, c.value == null ? "" : String(c.value)])),
  })));
  const [confirm, setConfirm] = useState(false);

  const total = (l: (typeof lines)[number]) => round(Number(l.qty_accepted) + Number(l.qty_rejected) + Number(l.qty_hold));
  const needsReason = (l: (typeof lines)[number]) => Number(l.qty_rejected) + Number(l.qty_hold) > 0;
  const ready = inspection.lines.every((source) => {
    const l = lines.find((x) => x.id === source.id)!;
    return total(l) === source.received && (!needsReason(l) || l.reason.trim().length >= 5);
  });

  const save = useMutation({
    mutationFn: async (thenComplete: boolean) => {
      const saved = await inspectionApi.save(inspection.number, inspection.version, lines.map(({ values, ...l }) => ({
        ...l,
        qty_accepted: l.qty_accepted || "0", qty_rejected: l.qty_rejected || "0", qty_hold: l.qty_hold || "0",
        results: Object.entries(values).map(([parameter, value]) => ({ parameter: Number(parameter), value: value || null })),
      })));
      return thenComplete ? inspectionApi.complete(saved.number, saved.version) : saved;
    },
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ["purchase"] }), qc.invalidateQueries({ queryKey: ["inventory"] })]),
  });
  const set = (id: number, change: Partial<(typeof lines)[number]>) => setLines((all) => all.map((l) => (l.id === id ? { ...l, ...change } : l)));

  return (
    <div className="proc-page">
      <a href={`#${procurementPath("inspection")}`} className="proc-back"><ArrowLeft size={14} className="rtl:rotate-180" />{t("qc.back")}</a>
      <h2 className="proc-detail-h">{inspection.number} · {inspection.supplier}</h2>
      <p className="text-sm text-muted-foreground">
        <a className="order-link" href={`#${procurementPath("receiving", inspection.receipt_number)}`}>{inspection.receipt_number}</a> · {inspection.po_number} · {t("qc.receivedBy")} {inspection.received_by}
      </p>
      {save.error && (isConflict(save.error)
        ? <ConflictBanner onReload={() => { save.reset(); reload(); }} />
        : <Banner tone="danger">{save.error.message}</Banner>)}

      {inspection.lines.map((source) => {
        const line = lines.find((l) => l.id === source.id)!;
        const left = round(source.received - total(line));
        const qty = (key: "qty_accepted" | "qty_rejected" | "qty_hold") => (
          <input type="number" inputMode="decimal" min="0" step="0.001" className={BIG} value={line[key]} onChange={(e) => set(source.id, { [key]: e.target.value })} />
        );
        return (
          <FormSection key={source.id} title={`${source.sku} — ${source.name}`}
            description={[`${t("qc.received")} ${formatQty(source.received, source.uom)}`, source.batch].filter(Boolean).join(" · ")}
            actions={<Button type="button" size="sm" variant="outline" onClick={() => set(source.id, { qty_accepted: String(source.received), qty_rejected: "", qty_hold: "" })}><Tick size={13} />{t("qc.acceptAll")}</Button>}>
            {source.checks.length === 0 && <p className="is-wide text-[12px] text-muted-foreground">{t("qc.noChecks")}</p>}
            {source.checks.map((c) => {
              const value = line.values[c.parameter] ?? "";
              const bad = outside(c, value);
              return (
                <Field key={c.parameter} label={`${c.name}${c.unit ? ` (${c.unit})` : ""}`} hint={limits(c)} error={bad ? `${t("qc.outOfRange")}: ${limits(c)}` : undefined}>
                  <input type="number" inputMode="decimal" step="0.001" className={`proc-input ${bad ? "!border-[#e8552d] !text-[#b4441f]" : ""}`} value={value}
                    onChange={(e) => set(source.id, { values: { ...line.values, [c.parameter]: e.target.value } })} />
                </Field>
              );
            })}
            {/* Quantities start on their own row, below the measurements. */}
            <div className="col-span-full grid gap-4 md:grid-cols-3">
              <Field label={t("qc.accepted", { uom: source.uom })}>{qty("qty_accepted")}</Field>
              <Field label={t("qc.rejected", { uom: source.uom })}>{qty("qty_rejected")}</Field>
              <Field label={t("qc.hold", { uom: source.uom })}>{qty("qty_hold")}</Field>
            </div>
            <p role="status" className={`col-span-full text-[13px] font-medium ${left === 0 ? "text-[#2f8f5b]" : "text-[#b4441f]"}`}>
              {left === 0 ? t("qc.sumOk", { total: formatQty(source.received, source.uom) })
                : left > 0 ? t("qc.sumShort", { left: formatQty(left, source.uom) })
                : t("qc.sumOver", { over: formatQty(-left, source.uom) })}
            </p>
            {needsReason(line) && (
              <Field label={t("qc.reason")} required className="col-span-full">
                <input className="proc-input" maxLength={255} value={line.reason} onChange={(e) => set(source.id, { reason: e.target.value })} />
              </Field>
            )}
            <label className="proc-check-row col-span-full items-center">
              <input type="checkbox" className="proc-check" checked={line.mtc_attached} onChange={(e) => set(source.id, { mtc_attached: e.target.checked })} />
              {t("qc.mtc")}
            </label>
          </FormSection>
        );
      })}

      <section className="dashboard-card">
        <h3 className="proc-subhead">{t("qc.photos")}</h3>
        <DocumentsTab ownerType="INSPECTION" ownerId={inspection.number} canUpload />
      </section>

      <div className="proc-form-bar justify-end">
        <div className="flex gap-2">
          <Button type="button" variant="outline" disabled={save.isPending} onClick={() => save.mutate(false)}>{t("qc.save")}</Button>
          <Button type="button" disabled={save.isPending || !ready} onClick={() => setConfirm(true)}><Tick size={15} />{t("qc.complete")}</Button>
        </div>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={t("qc.complete")} description={t("qc.completeBody")} confirmLabel={t("qc.complete")}
        onConfirm={() => { setConfirm(false); save.mutate(true, { onSuccess: () => navigate(procurementPath("inspection", inspection.number)) }); }} />
    </div>
  );
}
