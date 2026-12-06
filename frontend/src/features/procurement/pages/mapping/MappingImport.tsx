import { useRef, useState } from "react";
import { CheckCircle2, Download, FileUp, Loader2, Upload, XCircle } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { downloadRowsCsv } from "../../../../lib/export";
import { Banner, FormSection } from "../../components/Field";
import { StatusChip } from "../../components/StatusChip";
import { mappingsApi } from "../../api";
import { useMappingActions } from "../../hooks/queries";
import { useMe } from "../../hooks/use-me";
import { navigate } from "../../hooks/use-route";
import { procurementPath } from "../../routes";
import { parseCsv, parseYesNo } from "../../lib/csv";
import { toMinor } from "../../lib/calc";
import { t, tMsg } from "../../i18n";
import { mappingFormSchema, type MappingPayload } from "../../types";

const COLUMNS = ["item_code", "supplier_code", "supplier_item_code", "purchase_uom", "conversion", "price", "currency", "moq", "lead_time_days", "valid_till", "preferred"];
const SAMPLE = [["GI-WR-200B", "SUP-0009", "SGW/BW/2.0", "MT", "1000", "812.50", "USD", "10", "30", "2027-03-31", "no"]];

interface PreviewRow { line: number; raw: Record<string, string>; payload?: MappingPayload; errors: string[] }

/** CSV import with a row-by-row error preview; only valid rows are imported. */
export function MappingImportPage() {
  const { can } = useMe();
  const { bulkCreate } = useMappingActions();
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [headerError, setHeaderError] = useState("");
  const [busy, setBusy] = useState(false);

  if (!can("mapping.edit")) return <Banner tone="warning">{t("perm.noEdit")}</Banner>;

  async function load(file: File) {
    setBusy(true);
    setHeaderError("");
    setFileName(file.name);
    try {
      const { headers, rows: raw } = parseCsv(await file.text());
      const missing = COLUMNS.filter((c) => !["supplier_item_code", "moq", "valid_till", "preferred"].includes(c) && !headers.includes(c));
      if (missing.length) { setHeaderError(t("import.missingCols", { cols: missing.join(", ") })); setRows(null); return; }
      if (raw.length > 500) { setHeaderError(t("import.tooMany")); setRows(null); return; }
      const lookups = await mappingsApi.lookups();
      const preview: PreviewRow[] = raw.map((r, i) => {
        const errors: string[] = [];
        const item = lookups.items.find((x) => x.code.toLowerCase() === r.item_code?.toLowerCase());
        const sup = lookups.suppliers.find((x) => x.code.toLowerCase() === r.supplier_code?.toLowerCase());
        if (!item) errors.push(t("import.unknownItem", { code: r.item_code || "—" }));
        if (!sup) errors.push(t("import.unknownSupplier", { code: r.supplier_code || "—" }));
        if (r.valid_till && !/^\d{4}-\d{2}-\d{2}$/.test(r.valid_till)) errors.push(t("import.badDate"));
        const parsed = mappingFormSchema.safeParse({
          itemId: item?.id ?? "", supplierId: sup?.id ?? "", supplierItemCode: r.supplier_item_code ?? "",
          purchaseUom: r.purchase_uom, conversion: r.conversion, lastPriceMinor: toMinor(Number(r.price) || 0),
          currency: (r.currency || "").toUpperCase(), moq: r.moq || 0, leadTimeDays: r.lead_time_days, validTill: r.valid_till ?? "",
          preferred: parseYesNo(r.preferred ?? ""),
        });
        if (!parsed.success) for (const issue of parsed.error.issues) if (!["itemId", "supplierId"].includes(String(issue.path[0]))) errors.push(`${issue.path.join(".")}: ${tMsg(issue.message)}`);
        if (r.price && Number.isNaN(Number(r.price))) errors.push(t("import.badPrice"));
        return { line: i + 2, raw: r, payload: parsed.success ? parsed.data : undefined, errors };
      });
      // Server dry-run for duplicates / blacklisted, on rows that parsed.
      const valid = preview.filter((p) => p.payload && !p.errors.length);
      const serverErrors = await mappingsApi.validate(valid.map((p) => p.payload!));
      valid.forEach((p, i) => p.errors.push(...Object.values(serverErrors[i]).map((m) => tMsg(m))));
      setRows(preview);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  const ok = rows?.filter((r) => !r.errors.length) ?? [];
  const bad = rows?.filter((r) => r.errors.length) ?? [];

  return (
    <div className="proc-page proc-form">
      <FormSection title={t("mapping.import")} description={t("import.help")} actions={
        <Button size="sm" variant="outline" type="button" onClick={() => downloadRowsCsv("item-supplier-mapping-template", COLUMNS, SAMPLE)}><Download size={13} />{t("import.template")}</Button>
      }>
        <div className="proc-dropzone is-wide">
          <FileUp size={20} aria-hidden="true" />
          <p>{fileName || t("import.choose")}</p>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}{t("import.select")}
          </Button>
          <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" aria-label={t("import.select")} onChange={(e) => e.target.files?.[0] && void load(e.target.files[0])} />
        </div>
        {headerError && <div className="is-wide"><Banner tone="danger">{headerError}</Banner></div>}
      </FormSection>

      {rows && (
        <section className="dashboard-card proc-list-card">
          <div className="proc-list-head">
            <div className="card-heading"><div><h2>{t("import.preview")}</h2></div></div>
            <div className="flex gap-2">
              <StatusChip status="Active" label={t("import.valid", { n: ok.length })} />
              {bad.length > 0 && <StatusChip status="Rejected" label={t("import.invalid", { n: bad.length })} />}
            </div>
          </div>
          <div className="desktop-table">
            <table>
              <thead><tr><th>{t("import.line")}</th><th>{t("col.item")}</th><th>{t("col.supplier")}</th><th>{t("col.purchaseUom")}</th><th className="text-end">{t("col.lastPrice")}</th><th>{t("col.status")}</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.line} className={r.errors.length ? "has-error" : undefined}>
                    <td>{r.line}</td>
                    <td>{r.raw.item_code}</td>
                    <td>{r.raw.supplier_code}</td>
                    <td>{r.raw.purchase_uom} × {r.raw.conversion}</td>
                    <td className="text-end">{r.raw.currency} {r.raw.price}</td>
                    <td className="!h-auto py-2">
                      {r.errors.length ? (
                        <ul className="space-y-0.5">{r.errors.map((e) => <li key={e} className="proc-error flex items-center gap-1"><XCircle size={12} aria-hidden="true" />{e}</li>)}</ul>
                      ) : <span className="inline-flex items-center gap-1 text-positive"><CheckCircle2 size={13} aria-hidden="true" />{t("import.ok")}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="proc-form-bar">
            <p className="flex-1 text-[12px] text-muted-foreground">{bad.length ? t("import.skipNote", { n: bad.length }) : t("import.allGood")}</p>
            <Button type="button" variant="outline" asChild><a href={`#${procurementPath("item-supplier-mapping")}`}>{t("common.cancel")}</a></Button>
            <Button type="button" disabled={!ok.length || bulkCreate.isPending} onClick={async () => {
              await bulkCreate.mutateAsync(ok.map((r) => r.payload!));
              navigate(procurementPath("item-supplier-mapping"));
            }}>{bulkCreate.isPending ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}{t("import.importN", { n: ok.length })}</Button>
          </div>
          {bulkCreate.isError && <Banner tone="danger">{tMsg(bulkCreate.error.message)}</Banner>}
        </section>
      )}
    </div>
  );
}
