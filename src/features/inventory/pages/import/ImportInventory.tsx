import { useEffect, useRef, useState } from "react";
import { Check, Download, FileSpreadsheet, Loader2, Trash2, Upload, X } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { cn } from "../../../../lib/utils";
import { Banner } from "../../../procurement/components/Field";
import { ConfirmDialog } from "../../../procurement/components/Dialogs";
import { useMe } from "../../../procurement/hooks/use-me";
import { registerLeaveGuard } from "../../../procurement/hooks/use-route";
import { formatDate } from "../../../procurement/lib/format";
import { importsApi } from "../../api";
import { autoMap, missingRequired } from "../../lib/inventory";
import { ACCEPT, downloadTemplate, fileSize, MAX_ROWS, parseSpreadsheet, type ParsedFile, type ParseError } from "./parse";
import { MapStep } from "./MapStep";
import { ReviewStep } from "./ReviewStep";
import { ResultStep } from "./ResultStep";
import { RecentImports } from "./RecentImports";
import { t, type I18nKey } from "../../i18n";
import type { ColumnMapping, ImportMode, ImportRecord } from "../../types";

const STEPS: I18nKey[] = ["imp.step.upload", "imp.step.map", "imp.step.review", "imp.step.result"];
const MODES: { value: ImportMode; title: I18nKey; body: I18nKey }[] = [
  { value: "upsert", title: "imp.mode.upsert", body: "imp.mode.upsertBody" },
  { value: "qty_only", title: "imp.mode.qtyOnly", body: "imp.mode.qtyOnlyBody" },
  { value: "add_only", title: "imp.mode.addOnly", body: "imp.mode.addOnlyBody" },
];

export function ImportInventory() {
  const { can, isPending } = useMe();
  const [step, setStep] = useState(1);
  const [parsed, setParsed] = useState<ParsedFile | null>(null);
  const [parseError, setParseError] = useState<ParseError | null>(null);
  const [parsing, setParsing] = useState(false);
  const [mode, setMode] = useState<ImportMode>("upsert");
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [duplicateOf, setDuplicateOf] = useState<ImportRecord | null>(null);
  const [duplicateOk, setDuplicateOk] = useState(false);
  const [result, setResult] = useState<ImportRecord | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [importFailed, setImportFailed] = useState(false);

  // Leaving with a file loaded (before the result) asks for confirmation.
  const dirty = useRef(false);
  dirty.current = !!parsed && step < 4;
  useEffect(() => registerLeaveGuard({ dirty: () => dirty.current }), []);

  function reset() {
    if (parsed) URL.revokeObjectURL(parsed.url);
    setStep(1); setParsed(null); setParseError(null); setMapping(null); setDuplicateOf(null); setDuplicateOk(false); setResult(null); setImportFailed(false);
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setParseError(null);
    setParsing(true);
    try {
      const res = await parseSpreadsheet(file);
      if ("error" in res) { setParseError(res.error); return; }
      setParsed(res);
      setMapping(autoMap(res.headers));
      setDuplicateOk(false);
      setDuplicateOf(await importsApi.findDuplicate(file.name, file.size));
    } finally {
      setParsing(false);
    }
  }

  if (!isPending && !can("inventory.import")) return <Banner tone="warning">{t("imp.noPermission")}</Banner>;

  return (
    <div className="proc-page">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">{t("imp.description")}</p>
        <Button variant="outline" onClick={() => void downloadTemplate()}><Download size={15} />{t("imp.template")}</Button>
      </div>

      <section className="dashboard-card inv-wizard" aria-labelledby="imp-title">
        <h2 id="imp-title" className="sr-only">{t("imp.title")}</h2>
        <Stepper step={step} />
        {importFailed && step === 3 && <Banner tone="danger">{t("imp.result.error")}</Banner>}

        {step === 1 && (
          <div className="inv-step">
            {!parsed ? (
              <Dropzone onFile={onFile} busy={parsing} />
            ) : (
              <div className="inv-file">
                <span className="card-icon !h-10 !w-10"><FileSpreadsheet size={18} /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{parsed.file.name}</p>
                  <p className="text-xs text-muted-foreground">{fileSize(parsed.file.size)} · {t("imp.rows", { n: parsed.rows.length.toLocaleString("en-US") })} · {t("imp.columns", { n: parsed.headers.length })}</p>
                </div>
                <Button variant="ghost" size="sm" onClick={reset}><Trash2 size={13} />{t("imp.removeFile")}</Button>
              </div>
            )}
            {parseError && <Banner tone="danger">{t(`imp.parse.${parseError}` as I18nKey, { rows: MAX_ROWS.toLocaleString("en-US") })}</Banner>}
            {duplicateOf && !duplicateOk && (
              <Banner tone="warning" action={<div className="flex gap-2"><Button size="sm" variant="ghost" onClick={reset}>{t("imp.removeFile")}</Button><Button size="sm" variant="outline" onClick={() => setDuplicateOk(true)}>{t("imp.continue")}</Button></div>}>
                {t("imp.duplicate", { date: formatDate(duplicateOf.at), user: duplicateOf.user })}
              </Banner>
            )}

            <fieldset className="inv-modes">
              <legend className="proc-subhead">{t("imp.mode")}</legend>
              {MODES.map((m) => (
                <label key={m.value} className={cn("inv-mode", mode === m.value && "is-active")}>
                  <input type="radio" name="mode" value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} className="sr-only" />
                  <span className="inv-mode-dot" aria-hidden="true">{mode === m.value && <Check size={11} />}</span>
                  <span><span className="block font-medium">{t(m.title)}</span><span className="block text-xs text-muted-foreground">{t(m.body)}</span></span>
                </label>
              ))}
            </fieldset>

            <StepActions>
              {parsed && <Button variant="ghost" onClick={() => setConfirmCancel(true)}><X size={14} />{t("imp.cancel")}</Button>}
              <Button disabled={!parsed || (!!duplicateOf && !duplicateOk)} onClick={() => setStep(2)}>{t("imp.next")}</Button>
            </StepActions>
          </div>
        )}

        {step === 2 && parsed && mapping && (
          <div className="inv-step">
            <MapStep parsed={parsed} mapping={mapping} onChange={setMapping} />
            <StepActions>
              <Button variant="ghost" onClick={() => setConfirmCancel(true)}><X size={14} />{t("imp.cancel")}</Button>
              <Button variant="outline" onClick={() => setStep(1)}>{t("imp.back")}</Button>
              <Button disabled={missingRequired(mapping).length > 0} onClick={() => setStep(3)}>{t("imp.next")}</Button>
            </StepActions>
          </div>
        )}

        {step === 3 && parsed && mapping && (
          <ReviewStep
            parsed={parsed}
            mapping={mapping}
            mode={mode}
            onBack={() => setStep(2)}
            onCancel={() => setConfirmCancel(true)}
            onStart={() => { setImportFailed(false); setStep(4); }}
            onDone={(r) => { setResult(r); dirty.current = false; }}
            onError={() => { setStep(3); setImportFailed(true); }}
          />
        )}

        {step === 4 && <ResultStep result={result} onAnother={reset} />}
      </section>

      <RecentImports />

      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title={t("imp.cancelTitle")}
        description={t("imp.cancelBody")}
        confirmLabel={t("imp.cancelConfirm")}
        danger
        onConfirm={() => { reset(); setConfirmCancel(false); }}
      />
    </div>
  );
}

function Stepper({ step }: { step: number }) {
  return (
    <>
      <ol className="inv-stepper" aria-label={t("imp.progress")}>
        {STEPS.map((label, i) => {
          const n = i + 1;
          return (
            <li key={label} className={cn(n < step && "is-done", n === step && "is-current")} aria-current={n === step ? "step" : undefined}>
              <span className="inv-step-n">{n < step ? <Check size={13} /> : n}</span>
              <span>{t(label)}</span>
            </li>
          );
        })}
      </ol>
      <p className="inv-stepper-compact" aria-hidden="true">{t("imp.stepOf", { n: step, total: STEPS.length })} · <b>{t(STEPS[step - 1])}</b></p>
    </>
  );
}

function Dropzone({ onFile, busy }: { onFile: (f: File | undefined) => void; busy: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  return (
    <div
      className={cn("proc-dropzone inv-dropzone", drag && "is-drag")}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); onFile(e.dataTransfer.files[0]); }}
    >
      {busy ? <Loader2 size={22} className="animate-spin" /> : <Upload size={22} aria-hidden="true" />}
      <p className="text-sm font-medium text-foreground">{busy ? t("imp.reading") : t("imp.drop")}</p>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>{t("imp.browse")}</Button>
      <input ref={input} type="file" accept={ACCEPT} className="sr-only" aria-label={t("imp.browse")} onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
      <p className="text-xs">{t("imp.limits", { rows: MAX_ROWS.toLocaleString("en-US") })}</p>
    </div>
  );
}

export function StepActions({ children }: { children: React.ReactNode }) {
  return <div className="inv-step-actions">{children}</div>;
}
