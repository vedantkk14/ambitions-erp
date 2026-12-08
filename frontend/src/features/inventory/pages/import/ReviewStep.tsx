import { useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Download, PlusCircle, RefreshCw, X, XCircle } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { DataState } from "../../../../components/ui/async-state";
import { cn } from "../../../../lib/utils";
import { Banner } from "../../../procurement/components/Field";
import { ConfirmDialog } from "../../../procurement/components/Dialogs";
import { useMe } from "../../../procurement/hooks/use-me";
import { formatMoney } from "../../../procurement/lib/format";
import { useCommitImport, useLocations, useStockLookup } from "../../hooks";
import { buildReview, reviewSummary, sumByUom, valueImpactFils, type ExistingItem } from "../../lib/inventory";
import { formatStockQty } from "../../components";
import { errorRowsCsv, downloadText, type ParsedFile } from "./parse";
import { fieldLabel } from "./MapStep";
import { StepActions } from "./ImportInventory";
import { t, type I18nKey } from "../../i18n";
import type { ColumnMapping, ImportCommitRow, ImportRecord, ReviewRow, RowIssue } from "../../types";

type Filter = "all" | "new" | "update" | "errors" | "warnings";
const SHOW_MAX = 200;

export const describeIssue = (i: RowIssue) =>
  t(`imp.issue.${i.code}` as I18nKey, { field: i.field ? fieldLabel(i.field) : "", value: i.value ?? "" });

export function ReviewStep({ parsed, mapping, onBack, onCancel, onStart, onDone, onError }: {
  parsed: ParsedFile;
  mapping: ColumnMapping;
  onBack: () => void;
  onCancel: () => void;
  onStart: () => void;
  onDone: (r: ImportRecord) => void;
  onError: () => void;
}) {
  const { can } = useMe();
  const lookup = useStockLookup(true);
  const locations = useLocations();
  const commit = useCommitImport();
  const [filter, setFilter] = useState<Filter>("all");
  const [confirm, setConfirm] = useState(false);
  const locked = useRef(false);

  const existing = useMemo(() => new Map<string, ExistingItem>((lookup.data ?? []).map((i) => [i.sku.toLowerCase(), i])), [lookup.data]);
  const review = useMemo(() => (lookup.data && locations.data ? buildReview(parsed.rows, mapping, existing, locations.data) : []), [lookup.data, locations.data, parsed.rows, mapping, existing]);
  const summary = reviewSummary(review);
  const valid = review.filter((r) => r.kind !== "error");
  const impact = valueImpactFils(review, existing);
  const qtyDelta = sumByUom(valid.map((r) => ({ qty: (r.qty ?? 0) - (r.oldQty ?? 0), uom: r.uom })));

  if (lookup.isPending || locations.isPending) return <div className="inv-step"><div className="skeleton h-40" /></div>;
  if (lookup.isError || locations.isError) return <div className="inv-step"><DataState error onRetry={() => { void lookup.refetch(); void locations.refetch(); }} /></div>;

  const visible = review.filter((r) =>
    filter === "all" ? true : filter === "new" ? r.kind === "new" : filter === "update" ? r.kind === "update" : filter === "errors" ? r.kind === "error" : r.kind !== "error" && r.warnings.length > 0,
  );
  const tabs: { key: Filter; label: string; n: number; tone?: string }[] = [
    { key: "all", label: t("imp.sum.total"), n: summary.total },
    { key: "new", label: t("imp.sum.new"), n: summary.new, tone: "success" },
    { key: "update", label: t("imp.sum.update"), n: summary.update, tone: "info" },
    { key: "errors", label: t("imp.sum.errors"), n: summary.errors, tone: "danger" },
    { key: "warnings", label: t("imp.sum.warnings"), n: summary.warnings, tone: "warning" },
  ];

  async function runImport() {
    if (locked.current || !valid.length) return;
    locked.current = true;
    setConfirm(false);
    onStart();
    const errorCsv = summary.errors ? errorRowsCsv(parsed.headers, parsed.rows, review, describeIssue) : undefined;
    try {
      const record = await commit.mutateAsync({
        fileName: parsed.file.name, size: parsed.file.size, failed: summary.errors, originalUrl: parsed.url, errorCsv,
        rows: valid.map<ImportCommitRow>((r) => ({
          sku: r.sku, qty: r.qty ?? 0, location: r.location as ImportCommitRow["location"], batch: r.batch, unitCostFils: r.unitCostFils,
        })),
      });
      onDone(record);
    } catch {
      locked.current = false;
      onError();
    }
  }

  return (
    <div className="inv-step">
      <div className="inv-summary" role="toolbar" aria-label={t("imp.sum.label")}>
        {tabs.map((x) => (
          <button key={x.key} type="button" aria-pressed={filter === x.key} className={cn("inv-sum-chip", x.tone && `tone-${x.tone}`, filter === x.key && "is-active")} onClick={() => setFilter(x.key)}>
            <span className="inv-sum-n">{x.n.toLocaleString("en-US")}</span>{x.label}
          </button>
        ))}
      </div>

      {summary.errors > 0 && <Banner tone="danger">{t("imp.review.errorsNote", { n: summary.errors })}</Banner>}
      {valid.length === 0 && <Banner tone="warning">{t("imp.review.nothing")}</Banner>}

      {visible.length === 0 ? <DataState title={t("imp.review.noneInFilter")} /> : (
        <div className="desktop-table inv-review">
          <table>
            <thead>
              <tr>
                <th scope="col" className="w-10"><span className="sr-only">{t("imp.review.result")}</span></th>
                <th scope="col">{t("imp.review.line")}</th>
                <th scope="col">{t("imp.field.sku")}</th>
                <th scope="col">{t("imp.field.name")}</th>
                <th scope="col" className="text-end">{t("imp.field.qty")}</th>
                <th scope="col">{t("imp.field.location")}</th>
                <th scope="col">{t("imp.field.batch")}</th>
                <th scope="col">{t("imp.review.notes")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.slice(0, SHOW_MAX).map((r) => (
                <tr key={r.line} className={cn(r.kind === "error" && "has-error")}>
                  <td><RowIcon r={r} /></td>
                  <td className="text-muted-foreground">{r.line}</td>
                  <td className="font-medium">{r.sku || "—"}</td>
                  <td><span className="block max-w-56 truncate" title={r.name}>{r.name || "—"}</span></td>
                  <td className="text-end tabular-nums">
                    {r.kind === "update" && r.oldQty !== undefined && r.qty !== null ? (
                      <span className="inline-flex items-center gap-1"><span className="text-muted-foreground">{formatStockQty(r.oldQty, r.uom)}</span><ArrowRight size={11} className="rtl:rotate-180" aria-label={t("imp.review.to")} /><b className="font-medium">{formatStockQty(r.qty, r.uom)}</b></span>
                    ) : r.qty !== null ? formatStockQty(r.qty, r.uom) : "—"}
                  </td>
                  <td>{r.location || "—"}</td>
                  <td>{r.batch || "—"}</td>
                  <td className="!h-auto py-2">
                    <ul className="space-y-0.5">
                      {r.errors.map((e, i) => <li key={`e${i}`} className="proc-error">{describeIssue(e)}</li>)}
                      {r.warnings.map((w, i) => <li key={`w${i}`} className="text-[11px] text-[#957024]">{describeIssue(w)}</li>)}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {visible.length > SHOW_MAX && <p className="px-5 py-3 text-xs text-muted-foreground">{t("imp.review.showing", { n: SHOW_MAX, total: visible.length.toLocaleString("en-US") })}</p>}
        </div>
      )}

      <StepActions>
        <Button variant="ghost" onClick={onCancel}><X size={14} />{t("imp.cancel")}</Button>
        {summary.errors > 0 && (
          <Button variant="outline" onClick={() => downloadText(`${parsed.file.name.replace(/\.[^.]+$/, "")}-errors.csv`, errorRowsCsv(parsed.headers, parsed.rows, review, describeIssue))}>
            <Download size={14} />{t("imp.review.downloadErrors")}
          </Button>
        )}
        <Button variant="outline" onClick={onBack}>{t("imp.back")}</Button>
        <Button disabled={!valid.length || commit.isPending} onClick={() => setConfirm(true)}>{t("imp.review.importN", { n: valid.length.toLocaleString("en-US") })}</Button>
      </StepActions>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("imp.confirm.title")}
        description={t("imp.confirm.body", { file: parsed.file.name })}
        confirmLabel={t("imp.review.importN", { n: valid.length.toLocaleString("en-US") })}
        onConfirm={runImport}
      >
        <dl className="proc-meta is-plain inv-confirm">
          <div><dt>{t("imp.sum.new")}</dt><dd>{summary.new}</dd></div>
          <div><dt>{t("imp.sum.update")}</dt><dd>{summary.update}</dd></div>
          <div><dt>{t("imp.confirm.skipped")}</dt><dd>{summary.errors}</dd></div>
          {can("inventory.value") && <div><dt>{t("imp.confirm.valueImpact")}</dt><dd className={impact < 0 ? "text-[#b4441f]" : "text-positive"}>{impact > 0 ? "+" : impact < 0 ? "−" : ""}{formatMoney(Math.abs(impact))}</dd></div>}
          <div className="col-span-full"><dt>{t("imp.confirm.qtyChange")}</dt><dd>{Object.entries(qtyDelta).map(([uom, q]) => `${q > 0 ? "+" : ""}${formatStockQty(q, uom)}`).join(" · ") || "—"}</dd></div>
        </dl>
      </ConfirmDialog>
    </div>
  );
}

function RowIcon({ r }: { r: ReviewRow }) {
  if (r.kind === "error") return <XCircle size={15} className="text-[#b4441f]" aria-label={t("imp.sum.errors")} />;
  if (r.warnings.length) return <AlertTriangle size={15} className="text-[#957024]" aria-label={t("imp.sum.warnings")} />;
  if (r.kind === "update") return <RefreshCw size={15} className="text-[#526f91]" aria-label={t("imp.sum.update")} />;
  return r.kind === "new" ? <PlusCircle size={15} className="text-positive" aria-label={t("imp.sum.new")} /> : <CheckCircle2 size={15} />;
}
