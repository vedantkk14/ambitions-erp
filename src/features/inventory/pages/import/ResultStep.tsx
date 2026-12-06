import { useEffect, useState } from "react";
import { CheckCircle2, AlertTriangle, XCircle, Boxes, Upload } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { navigate } from "../../../procurement/hooks/use-route";
import { downloadText } from "./parse";
import { StepActions } from "./ImportInventory";
import { t } from "../../i18n";
import type { ImportRecord } from "../../types";

/** Mock progress while the import runs, then a success / partial summary. */
export function ResultStep({ result, onAnother }: { result: ImportRecord | null; onAnother: () => void }) {
  const [progress, setProgress] = useState(8);
  useEffect(() => {
    if (result) { setProgress(100); return; }
    const id = setInterval(() => setProgress((p) => Math.min(92, p + Math.max(1, (92 - p) / 6))), 120);
    return () => clearInterval(id);
  }, [result]);

  if (!result) {
    return (
      <div className="inv-step" aria-live="polite">
        <p className="font-medium">{t("imp.result.importing")}</p>
        <div className="inv-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} aria-label={t("imp.result.importing")}>
          <span style={{ width: `${progress}%` }} />
        </div>
        <p className="text-xs text-muted-foreground">{t("imp.result.keepOpen")}</p>
      </div>
    );
  }

  const Icon = result.status === "Completed" ? CheckCircle2 : result.status === "Partial" ? AlertTriangle : XCircle;
  return (
    <div className="inv-step" aria-live="polite">
      <div className={`inv-result tone-${result.status.toLowerCase()}`}>
        <Icon size={28} aria-hidden="true" />
        <div>
          <p className="text-lg font-semibold">{t(result.status === "Completed" ? "imp.result.done" : result.status === "Partial" ? "imp.result.partial" : "imp.result.failed")}</p>
          <p className="text-sm text-muted-foreground">{t("imp.result.counts", { ok: result.ok.toLocaleString("en-US"), failed: result.failed.toLocaleString("en-US") })}</p>
        </div>
      </div>
      <StepActions>
        {result.errorCsv && <Button variant="outline" onClick={() => downloadText(`${result.fileName.replace(/\.[^.]+$/, "")}-errors.csv`, result.errorCsv!)}>{t("imp.review.downloadErrors")}</Button>}
        <Button variant="outline" onClick={onAnother}><Upload size={14} />{t("imp.result.another")}</Button>
        {result.ok > 0 && <Button onClick={() => navigate("inventory/overview", { import: result.id })}><Boxes size={14} />{t("imp.result.view")}</Button>}
      </StepActions>
    </div>
  );
}
