import { ArrowDownToLine, ChartBarDecreasing } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";
import { downloadRowsCsv } from "../../../lib/export";
import { formatMoney } from "../../procurement/lib/format";
import { useIsMobile } from "../../procurement/hooks/use-media";
import { ClosedState, reasonLabel, Widget } from "../components";
import { fmtDuration, fmtKg, fmtNum, fmtPct, scrapPct } from "../lib/production";
import { t } from "../i18n";
import type { LossesResponse, LossRow } from "../types";

export type LossTab = "downtime" | "scrap";

/** Downtime (minutes) and scrap (kg, % of output) Pareto — top 5 + "Other". */
export function Losses({ data, isPending, isError, onRetry, tab, onTab, targeted }: {
  data?: LossesResponse;
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
  tab: LossTab | null;
  onTab: (t: LossTab) => void;
  targeted?: boolean;
}) {
  const mobile = useIsMobile();
  const exportCsv = () => data && downloadRowsCsv(
    "production-losses",
    ["Type", "Reason", "Value", "Unit", "Share", "Cumulative"],
    [
      ...data.downtime.map((r) => ["Downtime", reasonLabel(r.reason), String(r.value), "min", fmtPct(r.pct), fmtPct(r.cumPct)]),
      ...data.scrap.map((r) => ["Scrap", reasonLabel(r.reason), String(r.value), "kg", fmtPct(r.pct), fmtPct(r.cumPct)]),
    ],
  );
  const show = (k: LossTab) => !mobile || (tab ?? "downtime") === k;
  return (
    <Widget
      id="prd-losses" icon={ChartBarDecreasing} title={t("prd.loss.title")} className={targeted ? "is-targeted" : undefined}
      isPending={isPending && !data} isError={isError && !data} onRetry={onRetry}
      actions={
        <>
          {mobile && (
            <div className="segment" role="radiogroup" aria-label={t("prd.loss.title")}>
              {(["downtime", "scrap"] as const).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={(tab ?? "downtime") === k} data-state={(tab ?? "downtime") === k ? "active" : undefined} onClick={() => onTab(k)}>
                  {t(k === "downtime" ? "prd.loss.downtime" : "prd.loss.scrap")}
                </button>
              ))}
            </div>
          )}
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={!data || (!data.downtime.length && !data.scrap.length)}><ArrowDownToLine size={13} /><span className="max-sm:sr-only">{t("prd.exportCsv")}</span></Button>
        </>
      }
    >
      {data && (data.closed ? <ClosedState reason={data.closed} /> : (
        <div className="prd-losses">
          {show("downtime") && (
            <Pareto
              title={t("prd.loss.downtime")} active={tab === "downtime"} rows={data.downtime} unit="min"
              total={t("prd.loss.totalDown", { dur: fmtDuration(data.downtimeTotalMin) })}
              fmt={(v) => fmtDuration(v)}
            />
          )}
          {show("scrap") && (
            <Pareto
              title={t("prd.loss.scrap")} active={tab === "scrap"} rows={data.scrap} unit="kg"
              total={`${t("prd.loss.totalScrap", { kg: fmtKg(data.scrapTotalKg), pct: fmtPct(scrapPct(data.scrapTotalKg, data.producedKg)) })}${data.scrapCostFils != null ? ` · ${t("prd.loss.cost", { aed: formatMoney(data.scrapCostFils) })}` : ""}`}
              fmt={(v) => `${fmtNum(v)} kg`}
            />
          )}
        </div>
      ))}
    </Widget>
  );
}

function Pareto<R extends string>({ title, total, rows, fmt, active, unit }: {
  title: string; total: string; rows: LossRow<R>[]; fmt: (v: number) => string; active: boolean; unit: string;
}) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <section className={cn("prd-pareto", active && "is-active")} aria-label={title}>
      <header>
        <h3 className="prd-h3">{title}</h3>
        <p className="text-xs text-muted-foreground">{total}</p>
      </header>
      {rows.length === 0 ? <p className="prd-empty">{t("prd.loss.none")}</p> : (
        <table className="prd-pareto-table">
          <thead className="sr-only">
            <tr><th scope="col">Reason</th><th scope="col">{unit}</th><th scope="col">{t("prd.loss.share")}</th><th scope="col">{t("prd.loss.cum")}</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.reason} className={r.reason === "other" ? "is-other" : undefined}>
                <th scope="row">
                  <span className="prd-pareto-label">{reasonLabel(r.reason as never)}</span>
                  <span className="prd-pareto-bar" aria-hidden="true"><span style={{ inlineSize: `${(r.value / max) * 100}%` }} /></span>
                </th>
                <td>{fmt(r.value)}</td>
                <td className="text-muted-foreground">{fmtPct(r.pct, 0)}</td>
                <td className="prd-cum" title={t("prd.loss.cum")}>{fmtPct(r.cumPct, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
