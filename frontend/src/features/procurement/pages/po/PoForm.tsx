import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { CardSkeleton, DataState } from "../../../../components/ui/async-state";
import { locationsApi } from "../../../inventory/api";
import { isConflict } from "../../api/http";
import { ConflictBanner } from "../../components/DocDetail";
import { Banner, Field, FormSection } from "../../components/Field";
import { navigate } from "../../hooks/use-route";
import { procurementPath } from "../../routes";
import { poApi, type Po, type VatCode } from "./api";
import { usePo } from "./shared";
import { t } from "./i18n";

const toMinor = (value: string) => Math.round(Number(value || 0) * 100);
const toMajor = (minor: number) => (minor / 100).toFixed(2);

/** Edit a draft, or amend an approved/sent order (which keeps a revision). */
export function PoForm({ number }: { number: string }) {
  const query = usePo(number);
  if (query.isPending) return <div className="proc-page"><CardSkeleton /></div>;
  if (query.isError) return <div className="dashboard-card"><DataState error onRetry={() => query.refetch()} title={t("po.title")} /></div>;
  const po = query.data;
  if (!po.actions.includes("edit") && !po.actions.includes("amend")) return <Banner tone="warning">{t("po.notEditable")}</Banner>;
  // A new version means someone saved: start the form again from their values.
  return <Editor key={po.version} po={po} reload={() => void query.refetch()} />;
}

function Editor({ po, reload }: { po: Po; reload: () => void }) {
  const qc = useQueryClient();
  const amending = po.actions.includes("amend");
  const locations = useQuery({ queryKey: ["inventory", "locations"], queryFn: locationsApi.list });
  const [head, setHead] = useState({
    payment_terms: po.payment_terms, delivery_terms: po.delivery_terms, delivery_location: po.delivery_location_code,
    expected_delivery: po.expected_delivery ?? "", notes: po.notes, other_charges: toMajor(po.other_charges),
  });
  const [lines, setLines] = useState(() => po.lines.map((l) => ({
    id: l.id, qty: String(l.qty), unit_price: toMajor(l.unit_price), discount_pct: String(l.discount_pct),
    vat_code: l.vat_code, expected_delivery: l.expected_delivery ?? "", over_reason: l.over_reason,
  })));
  const [reason, setReason] = useState("");
  const [short, setShort] = useState(false);
  const back = procurementPath("purchase-orders", po.number);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...head,
        version: po.version,
        expected_delivery: head.expected_delivery || null,
        other_charges: toMinor(head.other_charges),
        lines: lines.map((l) => ({ ...l, unit_price: toMinor(l.unit_price), discount_pct: l.discount_pct || "0", expected_delivery: l.expected_delivery || null })),
      };
      return amending ? poApi.amend(po.number, { ...body, reason: reason.trim() }) : poApi.update(po.number, body);
    },
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ["purchase"] }), qc.invalidateQueries({ queryKey: ["inventory"] })]);
      navigate(back);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (amending && reason.trim().length < 5) { setShort(true); return; }
    if (!save.isPending) save.mutate();
  };
  const set = (key: keyof typeof head) => (e: { target: { value: string } }) => setHead({ ...head, [key]: e.target.value });
  const setLine = (id: number, key: string, value: string) => setLines((all) => all.map((l) => (l.id === id ? { ...l, [key]: value } : l)));

  return (
    <form className="proc-page" onSubmit={submit}>
      <a href={`#${back}`} className="proc-back"><ArrowLeft size={14} className="rtl:rotate-180" />{po.number}</a>
      <h2 className="proc-detail-h">{t(amending ? "po.amendTitle" : "po.editTitle", { number: po.number })}</h2>
      {amending && <Banner>{t("po.amendHint")}</Banner>}
      {save.error && (isConflict(save.error)
        ? <ConflictBanner onReload={() => { save.reset(); reload(); }} />
        : <Banner tone="danger">{save.error.message}</Banner>)}

      <FormSection title={t("po.header")}>
        <Field label={t("po.payment")}><input className="proc-input" maxLength={40} value={head.payment_terms} onChange={set("payment_terms")} /></Field>
        <Field label={t("po.delivery")}><input className="proc-input" maxLength={80} value={head.delivery_terms} onChange={set("delivery_terms")} /></Field>
        <Field label={t("po.location")}>
          <select className="proc-select" value={head.delivery_location} onChange={set("delivery_location")}>
            <option value="">{t("po.anyLocation")}</option>
            {(locations.data ?? []).map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
        </Field>
        <Field label={t("po.expected")}><input type="date" className="proc-input" value={head.expected_delivery} onChange={set("expected_delivery")} /></Field>
        <Field label={`${t("po.charges")} (${po.currency})`}><input type="number" min="0" step="0.01" className="proc-input" value={head.other_charges} onChange={set("other_charges")} /></Field>
        <Field label={t("po.notes")} wide><textarea className="proc-input py-2" rows={2} value={head.notes} onChange={set("notes")} /></Field>
      </FormSection>

      {po.lines.map((source) => {
        const line = lines.find((l) => l.id === source.id)!;
        const input = (key: "qty" | "unit_price" | "discount_pct", step: string, min = "0") => (
          <input type="number" required={key !== "discount_pct"} min={min} step={step} className="proc-input" value={line[key]} onChange={(e) => setLine(source.id, key, e.target.value)} />
        );
        return (
          <FormSection key={source.id} title={`${source.sku} — ${source.name}`}>
            <Field label={t("po.qtyIn", { uom: source.purchase_uom })}>{input("qty", "0.001", "0.001")}</Field>
            <Field label={t("po.priceIn", { code: po.currency })}>{input("unit_price", "0.01")}</Field>
            <Field label={t("po.discount")}>{input("discount_pct", "0.01")}</Field>
            <Field label={t("po.vat")}>
              <select className="proc-select" value={line.vat_code} onChange={(e) => setLine(source.id, "vat_code", e.target.value as VatCode)}>
                {(["VAT5", "ZERO", "REVERSE_CHARGE"] as const).map((v) => <option key={v} value={v}>{t(`po.vat.${v}`)}</option>)}
              </select>
            </Field>
            <Field label={t("po.expected")}><input type="date" className="proc-input" value={line.expected_delivery} onChange={(e) => setLine(source.id, "expected_delivery", e.target.value)} /></Field>
            <Field label={t("po.overReason")}><input className="proc-input" maxLength={255} value={line.over_reason} onChange={(e) => setLine(source.id, "over_reason", e.target.value)} /></Field>
          </FormSection>
        );
      })}

      {amending && (
        <FormSection title={t("po.amend")}>
          <Field label={t("po.amendReason")} required wide error={short && reason.trim().length < 5 ? t("po.reasonMin") : undefined}>
            <textarea className="proc-input py-2" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </FormSection>
      )}

      <div className="proc-form-bar justify-end">
        <div className="flex gap-2">
          <Button type="button" variant="outline" asChild><a href={`#${back}`}>{t("po.cancel").split(" ")[0]}</a></Button>
          <Button type="submit" disabled={save.isPending}>{t(amending ? "po.saveAmend" : "po.save")}</Button>
        </div>
      </div>
    </form>
  );
}
