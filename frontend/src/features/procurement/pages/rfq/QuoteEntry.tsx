import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { CardSkeleton, DataState } from "../../../../components/ui/async-state";
import { formatStockQty } from "../../../inventory/components";
import { isConflict } from "../../api/http";
import { ConflictBanner } from "../../components/DocDetail";
import { Banner, Field, FormSection } from "../../components/Field";
import { navigate } from "../../hooks/use-route";
import { formatDate, todayDubai } from "../../lib/format";
import { procurementPath } from "../../routes";
import { readFile, rfqApi, type Entry, type Rfq } from "./api";
import { useRfq } from "./shared";
import { t } from "./i18n";

interface Row { can: boolean; price: string; unit: string; conversion: string; lead: string; remarks: string }

function Grid({ rfq, entry, onReload }: { rfq: Rfq; entry: Entry; onReload: () => void }) {
  const qc = useQueryClient();
  const [header, setHeader] = useState({
    quote_ref: entry.quote_ref, quote_date: entry.quote_date ?? todayDubai(), valid_until: entry.valid_until ?? "",
    currency: entry.currency, payment_terms: entry.payment_terms, delivery_terms: entry.delivery_terms,
  });
  const [rows, setRows] = useState<Record<number, Row>>(() => Object.fromEntries(rfq.lines.map((l) => {
    const q = entry.quotes.find((x) => x.rfq_line === l.id);
    return [l.id, {
      can: q?.can_supply ?? true,
      price: q?.unit_price != null ? String(q.unit_price / 100) : "",
      unit: q?.quoted_uom || l.uom,
      conversion: q?.conversion != null ? String(q.conversion) : "",
      lead: String(q?.lead_time_days ?? entry.item_lead_times[l.item_ref] ?? entry.lead_time_days),
      remarks: q?.remarks ?? "",
    }];
  })));
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState("");
  const set = (id: number, patch: Partial<Row>) => setRows((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  const back = procurementPath("rfqs", rfq.number);

  const save = useMutation({
    mutationFn: async () => rfqApi.quote(rfq.number, entry.id, {
      version: rfq.version,
      header: { ...header, quote_date: header.quote_date || null, valid_until: header.valid_until || null },
      // A line left without a price, but still "can supply", was simply not quoted.
      lines: rfq.lines.filter((l) => !rows[l.id].can || rows[l.id].price !== "").map((l) => {
        const r = rows[l.id];
        return r.can
          ? { rfq_line: l.id, can_supply: true, unit_price: Math.round(Number(r.price) * 100), quoted_uom: r.unit, conversion: r.conversion || null, lead_time_days: r.lead === "" ? null : Number(r.lead), remarks: r.remarks }
          : { rfq_line: l.id, can_supply: false, remarks: r.remarks };
      }),
      attachment: file ? await readFile(file) : null,
    }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["purchase"] });
      navigate(back);
    },
  });

  const field = (key: keyof typeof header, label: string, type = "text") => (
    <Field label={label}><input type={type} className="proc-input" value={header[key]} onChange={(e) => setHeader({ ...header, [key]: e.target.value })} /></Field>
  );
  const cell = (id: number, key: "price" | "unit" | "conversion" | "lead" | "remarks", label: string, type = "number") => (
    <input className="proc-input" type={type} step="any" min="0" aria-label={label} disabled={!rows[id].can && key !== "remarks"} value={rows[id][key]} onChange={(e) => set(id, { [key]: e.target.value })} />
  );

  return (
    <form className="proc-page proc-form" onSubmit={(e) => {
      e.preventDefault();
      if (!file && !entry.attachment_name) { setProblem(t("rfq.attachFirst")); return; }
      setProblem("");
      save.mutate();
    }}>
      <a href={`#${back}`} className="proc-back"><ArrowLeft size={14} className="rtl:rotate-180" />{rfq.number}</a>
      {save.isError && (isConflict(save.error) ? <ConflictBanner onReload={() => { save.reset(); onReload(); }} /> : <Banner tone="danger">{save.error.message}</Banner>)}
      {problem && <Banner tone="danger">{problem}</Banner>}
      <FormSection title={t("rfq.quoteFor", { name: entry.name })}>
        {field("quote_ref", t("rfq.quoteRef"))}
        {field("quote_date", t("rfq.quoteDate"), "date")}
        {field("valid_until", t("rfq.valid"), "date")}
        {field("currency", t("rfq.currency"))}
        {field("payment_terms", t("rfq.payment"))}
        {field("delivery_terms", t("rfq.delivery"))}
        <Field label={t("rfq.attach")} wide hint={entry.attachment_name ? t("rfq.attached", { name: entry.attachment_name }) : undefined}>
          <input type="file" className="proc-input py-2" accept=".pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
      </FormSection>
      <section className="dashboard-card proc-form-section">
        <div className="proc-line-table overflow-x-auto">
          <table>
            <thead>
              <tr>{[t("rfq.item"), t("rfq.canSupply"), t("rfq.unitPrice"), t("rfq.quotedUnit"), t("rfq.conversion"), t("rfq.lead"), t("rfq.remarks")].map((h) => <th key={h} scope="col">{h}</th>)}</tr>
            </thead>
            <tbody>
              {rfq.lines.map((l) => (
                <tr key={l.id}>
                  <td className="min-w-44"><b className="font-medium">{l.sku}</b><span className="block text-[11px] text-muted-foreground">{formatStockQty(l.qty, l.uom)} · {formatDate(l.required_by)}</span></td>
                  <td><input type="checkbox" className="proc-check" aria-label={`${t("rfq.canSupply")} ${l.sku}`} checked={rows[l.id].can} onChange={(e) => set(l.id, { can: e.target.checked })} /></td>
                  <td className="w-32">{cell(l.id, "price", `${t("rfq.unitPrice")} ${l.sku}`)}</td>
                  <td className="w-24">{cell(l.id, "unit", `${t("rfq.quotedUnit")} ${l.sku}`, "text")}</td>
                  <td className="w-28">{cell(l.id, "conversion", `${t("rfq.conversion")} ${l.sku}`)}</td>
                  <td className="w-24">{cell(l.id, "lead", `${t("rfq.lead")} ${l.sku}`)}</td>
                  <td className="min-w-40">{cell(l.id, "remarks", `${t("rfq.remarks")} ${l.sku}`, "text")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <div className="proc-form-bar">
        <div className="flex-1" />
        <div className="flex gap-2">
          <Button type="button" variant="outline" asChild><a href={`#${back}`}>{t("rfq.back")}</a></Button>
          <Button type="submit" disabled={save.isPending}>{t("rfq.saveQuote")}</Button>
        </div>
      </div>
    </form>
  );
}

export function QuoteEntry({ number, entryId }: { number: string; entryId: number }) {
  const query = useRfq(number);
  const [reloads, setReloads] = useState(0);
  if (query.isPending) return <div className="proc-page"><CardSkeleton /></div>;
  const entry = query.data?.entries.find((e) => e.id === entryId);
  if (!query.data || !entry) return <div className="dashboard-card"><DataState error onRetry={() => query.refetch()} /></div>;
  return <Grid key={reloads} rfq={query.data} entry={entry} onReload={() => void query.refetch().then(() => setReloads((n) => n + 1))} />;
}
