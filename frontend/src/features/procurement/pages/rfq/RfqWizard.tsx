import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { DataState } from "../../../../components/ui/async-state";
import { formatStockQty } from "../../../inventory/components";
import { locationsApi } from "../../../inventory/api";
import { Banner, Field, FormSection } from "../../components/Field";
import { navigate } from "../../hooks/use-route";
import { addDays, formatDate, todayDubai } from "../../lib/format";
import { procurementPath } from "../../routes";
import { rfqApi, type OpenLine } from "./api";
import { rfqKey, SupplierChecklist } from "./shared";
import { t } from "./i18n";
import "../../../inventory/inventory.css";

const STEPS = ["rfq.step1", "rfq.step2", "rfq.step3", "rfq.step4"] as const;

export function RfqWizard() {
  const qc = useQueryClient();
  const lines = useQuery({ queryKey: [...rfqKey, "open-lines"], queryFn: rfqApi.openLines });
  const locations = useQuery({ queryKey: ["inventory", "locations"], queryFn: locationsApi.list });
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<number[]>([]);
  const [suppliers, setSuppliers] = useState<number[]>([]);
  const [form, setForm] = useState({ title: "", reply_by: addDays(todayDubai(), 3), delivery_location: "", terms: "" });
  const chosen = (lines.data ?? []).filter((l) => picked.includes(l.line_id));
  const refs = [...new Set(chosen.map((l) => l.item_ref))].sort();
  const names = useQuery({ queryKey: [...rfqKey, "suppliers", refs], queryFn: () => rfqApi.suppliers(refs), enabled: step === 3 });

  const create = useMutation({
    mutationFn: async () => {
      const rfq = await rfqApi.create({ pr_line_ids: picked, ...form });
      // If sending fails the draft still exists and can be sent from its page.
      await rfqApi.send(rfq.number, rfq.version, suppliers).catch(() => undefined);
      return rfq;
    },
    onSuccess: async (rfq) => {
      await qc.invalidateQueries({ queryKey: ["purchase"] });
      navigate(procurementPath("rfqs", rfq.number));
    },
  });

  const groups = Object.values((lines.data ?? []).reduce<Record<string, OpenLine[]>>((all, l) => ({ ...all, [l.sku]: [...(all[l.sku] ?? []), l] }), {}));
  const ready = [picked.length > 0, suppliers.length > 0, !!form.reply_by, true][step];
  const lineText = (l: OpenLine) => `${l.pr_number} · ${formatStockQty(l.qty, l.uom)} · ${t("rfq.requiredBy")} ${formatDate(l.required_by)}`;

  return (
    <div className="proc-page">
      <a href={`#${procurementPath("rfqs")}`} className="proc-back"><ArrowLeft size={14} className="rtl:rotate-180" />{t("rfq.title")}</a>
      <ol className="proc-tabs" aria-label={t("rfq.new")}>
        {STEPS.map((s, i) => <li key={s} className={`proc-tab ${i === step ? "is-active" : ""}`} aria-current={i === step ? "step" : undefined}>{i + 1}. {t(s)}</li>)}
      </ol>
      {create.isError && <Banner tone="danger">{create.error.message}</Banner>}

      {step === 0 && (
        <section className="dashboard-card proc-list-card">
          {lines.isPending ? <div className="skeleton m-6 h-24" />
            : lines.isError ? <DataState error onRetry={() => lines.refetch()} />
            : !groups.length ? <DataState title={t("rfq.noOpenLines")} />
            : groups.map((g) => (
              <div key={g[0].sku}>
                <p className="px-5 pt-3 text-[12px]"><b className="font-medium">{g[0].sku}</b> {g[0].name}</p>
                <ul className="inv-stockcard px-5 py-2">
                  {g.map((l) => (
                    <li key={l.line_id} className="items-center">
                      <label className="flex flex-1 items-center gap-3">
                        <input type="checkbox" className="proc-check" aria-label={t("rfq.select", { name: `${l.pr_number} ${l.sku}` })} checked={picked.includes(l.line_id)}
                          onChange={(e) => setPicked((p) => e.target.checked ? [...p, l.line_id] : p.filter((x) => x !== l.line_id))} />
                        <span>{lineText(l)}</span>
                      </label>
                      <span className="text-[11px] text-muted-foreground">{l.priority}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </section>
      )}
      {step === 1 && <section className="dashboard-card proc-list-card"><SupplierChecklist itemRefs={refs} picked={suppliers} onChange={setSuppliers} /></section>}
      {step === 2 && (
        <FormSection title={t("rfq.step3")}>
          <Field label={t("rfq.subject")}><input className="proc-input" value={form.title} placeholder={chosen.map((l) => l.sku).join(", ")} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label={t("rfq.replyBy")} required><input type="date" className="proc-input" value={form.reply_by} onChange={(e) => setForm({ ...form, reply_by: e.target.value })} /></Field>
          <Field label={t("rfq.deliverTo")}>
            <select className="proc-select" value={form.delivery_location} onChange={(e) => setForm({ ...form, delivery_location: e.target.value })}>
              <option value="">{t("rfq.anyLocation")}</option>
              {(locations.data ?? []).map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
          </Field>
          <Field label={t("rfq.terms")} wide><textarea className="proc-input min-h-24 py-2" value={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.value })} /></Field>
        </FormSection>
      )}
      {step === 3 && (
        <section className="dashboard-card proc-list-card">
          <ul className="inv-stockcard px-5 py-2">
            {chosen.map((l) => <li key={l.line_id}><b className="font-medium">{l.sku}</b><span>{lineText(l)}</span></li>)}
            <li><span>{t("rfq.step2")}</span><span className="text-end">{(names.data ?? []).filter((s) => suppliers.includes(s.id)).map((s) => s.name).join(", ")}</span></li>
            <li><span>{t("rfq.replyBy")}</span><span>{formatDate(form.reply_by)}</span></li>
          </ul>
        </section>
      )}

      <div className="proc-form-bar">
        <div className="flex-1" />
        <div className="flex gap-2">
          {step > 0 && <Button variant="outline" onClick={() => setStep(step - 1)}>{t("rfq.back")}</Button>}
          {step < 3
            ? <Button disabled={!ready} onClick={() => setStep(step + 1)}>{t("rfq.next")}</Button>
            : <Button disabled={create.isPending} onClick={() => create.mutate()}>{t("rfq.createSend")}</Button>}
        </div>
      </div>
    </div>
  );
}
