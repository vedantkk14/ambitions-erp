import { FileDown, FileWarning, History } from "lucide-react";
import { DataState } from "../../../../components/ui/async-state";
import { StatusChip } from "../../../procurement/components/StatusChip";
import { useIsMobile } from "../../../procurement/hooks/use-media";
import { useImportHistory } from "../../hooks";
import { exactTime } from "../../components";
import { downloadText, fileSize } from "./parse";
import { t, type I18nKey } from "../../i18n";
import type { ImportRecord } from "../../types";

const MODE: Record<ImportRecord["mode"], I18nKey> = { upsert: "imp.mode.upsert", qty_only: "imp.mode.qtyOnly", add_only: "imp.mode.addOnly" };
const TONE = { Completed: "success", Partial: "warning", Failed: "danger" } as const;
const STATUS: Record<ImportRecord["status"], I18nKey> = { Completed: "imp.status.completed", Partial: "imp.status.partial", Failed: "imp.status.failed" };

export function RecentImports() {
  const q = useImportHistory();
  const isMobile = useIsMobile();
  return (
    <section className="dashboard-card proc-list-card">
      <div className="proc-list-head">
        <div className="card-heading"><div><span className="card-icon"><History size={13} /></span><h2>{t("imp.recent")}</h2>{q.data && <span className="count-chip">{q.data.length}</span>}</div></div>
      </div>
      {q.isPending ? <div className="skeleton mx-6 mb-6 h-24" /> : q.isError ? <DataState error onRetry={() => q.refetch()} /> : !q.data.length ? <DataState title={t("imp.recentEmpty")} /> : isMobile ? (
        <ul className="proc-card-list">
          {q.data.map((r) => (
            <li key={r.id} className="proc-card-row">
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2"><p className="truncate font-medium">{r.fileName}</p><StatusChip status={r.status} tone={TONE[r.status]} label={t(STATUS[r.status])} /></div>
                <p className="text-[11px] text-muted-foreground">{exactTime(r.at)} · {r.user}</p>
                <p className="mt-1 text-[12px]">{t(MODE[r.mode])} · {t("imp.okFailed", { ok: r.ok, failed: r.failed })}</p>
                <Downloads r={r} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="desktop-table">
          <table>
            <thead><tr><th>{t("imp.col.date")}</th><th>{t("imp.col.file")}</th><th>{t("imp.col.user")}</th><th>{t("imp.mode")}</th><th className="text-end">{t("imp.col.rows")}</th><th>{t("inv.col.status")}</th><th><span className="sr-only">{t("imp.col.downloads")}</span></th></tr></thead>
            <tbody>
              {q.data.map((r) => (
                <tr key={r.id}>
                  <td>{exactTime(r.at)}</td>
                  <td><span className="block max-w-60 truncate font-medium" title={r.fileName}>{r.fileName}</span><span className="text-[10px] text-muted-foreground">{fileSize(r.size)}</span></td>
                  <td>{r.user}</td>
                  <td>{t(MODE[r.mode])}</td>
                  <td className="text-end tabular-nums"><span className="text-positive">{r.ok}</span> / <span className={r.failed ? "text-[#b4441f]" : undefined}>{r.failed}</span></td>
                  <td><StatusChip status={r.status} tone={TONE[r.status]} label={t(STATUS[r.status])} /></td>
                  <td><Downloads r={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Downloads({ r }: { r: ImportRecord }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {r.originalUrl ? (
        <a className="inv-dl" href={r.originalUrl} download={r.fileName}><FileDown size={13} />{t("imp.dl.original")}</a>
      ) : (
        <span className="inv-dl is-disabled" title={t("imp.dl.notKept")}><FileDown size={13} />{t("imp.dl.original")}</span>
      )}
      {r.errorCsv && (
        <button type="button" className="inv-dl" onClick={() => downloadText(`${r.fileName.replace(/\.[^.]+$/, "")}-errors.csv`, r.errorCsv!)}><FileWarning size={13} />{t("imp.dl.errors")}</button>
      )}
    </span>
  );
}
