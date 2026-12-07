import { useMe } from "../../procurement/hooks/use-me";
import { attainment, fmtDateTime, fmtDuration, fmtKg, fmtNum, fmtPct, goodKg, oee, onTimePct, scrapPct } from "../lib/production";
import { reasonLabel, stateLabel } from "../components";
import { rangeLabel } from "./FilterBar";
import { t, type I18nKey } from "../i18n";
import type { KpiResponse, LossesResponse, MachineSnapshot, ProdFilters, SeriesResponse } from "../types";

/** Print-only daily production report (KPIs, output table, losses). Hidden on screen; shown by @media print. */
export function PrintReport({ filters, kpis, series, losses, machines, now }: {
  filters: ProdFilters;
  kpis?: KpiResponse;
  series?: SeriesResponse;
  losses?: LossesResponse;
  machines?: MachineSnapshot[];
  now: number;
}) {
  const { me } = useMe();
  const c = kpis?.current;
  const o = c ? oee(c) : null;
  return (
    <div className="prd-print" aria-hidden="true">
      <header>
        <div>
          <p className="prd-print-company">Ambitions Metal Products LLC</p>
          <h1>{t("prd.print.title")}</h1>
          <p>{rangeLabel(filters)}{filters.shift !== "all" ? ` · ${t(`prd.shift.${filters.shift}` as I18nKey)}` : ""}{filters.line ? ` · ${filters.line}` : ""}{filters.family ? ` · ${t(`prd.fam.${filters.family}` as I18nKey)}` : ""}</p>
        </div>
        <p>{t("prd.print.generated", { time: fmtDateTime(now), user: me?.name ?? "" })}</p>
      </header>
      {kpis?.closed ? <p>{t(kpis.closed === "friday" ? "prd.closed.friday" : kpis.closed === "no_data" ? "prd.noData" : "prd.closed.no_shift")}</p> : c && (
        <dl>
          <div><dt>{t("prd.kpi.output")}</dt><dd>{fmtKg(goodKg(c))} · {fmtPct(attainment(goodKg(c), c.plannedKg))}</dd></div>
          <div><dt>{t("prd.kpi.oee")}</dt><dd>{fmtPct(o?.value)} ({t("prd.kpi.ape", { a: fmtPct(o?.availability, 0), p: fmtPct(o?.performance, 0), q: fmtPct(o?.quality, 0) })})</dd></div>
          <div><dt>{t("prd.kpi.ontime")}</dt><dd>{fmtPct(onTimePct(c.woOnTime, c.woCompleted), 0)} ({c.woOnTime}/{c.woCompleted})</dd></div>
          <div><dt>{t("prd.kpi.scrap")}</dt><dd>{fmtPct(scrapPct(c.rejectKg, c.producedKg))} · {fmtKg(c.rejectKg)}</dd></div>
          <div><dt>{t("prd.kpi.running")}</dt><dd>{kpis!.machinesRunning}/{kpis!.machinesTotal}</dd></div>
          <div><dt>{t("prd.kpi.behind")}</dt><dd>{kpis!.behind}</dd></div>
        </dl>
      )}
      {series && !series.closed && (
        <>
          <h2>{t("prd.chart.title")}</h2>
          <table>
            <thead><tr><th>{series.granularity === "hour" ? "Hour" : "Day"}</th><th>{t("prd.print.plannedKg")}</th><th>{t("prd.print.actualKg")}</th><th>{t("prd.print.attain")}</th></tr></thead>
            <tbody>
              {series.buckets.filter((b) => b.producedKg !== null).map((b) => (
                <tr key={b.key}><td>{b.label}</td><td>{fmtNum(b.plannedKg)}</td><td>{fmtNum(b.producedKg)}</td><td>{b.closed ? t("prd.chart.closed") : fmtPct(attainment(b.producedKg ?? 0, b.plannedKg))}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {machines && machines.length > 0 && (
        <>
          <h2>{t("prd.m.title")}</h2>
          <table>
            <thead><tr><th>{t("prd.wo.col.line")}</th><th>{t("prd.print.state")}</th><th>{t("prd.wo.col.wo")}</th></tr></thead>
            <tbody>{machines.map((m) => <tr key={m.id}><td>{m.name}</td><td>{m.onShift ? stateLabel(m.state) : t("prd.m.offShift")}{m.reason && m.state !== "running" && m.onShift ? ` · ${reasonLabel(m.reason)}` : ""}</td><td>{m.currentWo ? `${m.currentWo.no} · ${m.currentWo.producedQty}/${m.currentWo.plannedQty} ${m.unit}` : "—"}</td></tr>)}</tbody>
          </table>
        </>
      )}
      {losses && !losses.closed && (
        <div className="prd-print-cols">
          <div>
            <h2>{t("prd.loss.downtime")}</h2>
            <table><tbody>{losses.downtime.map((r) => <tr key={r.reason}><td>{reasonLabel(r.reason)}</td><td>{fmtDuration(r.value)}</td><td>{fmtPct(r.pct, 0)}</td></tr>)}</tbody></table>
          </div>
          <div>
            <h2>{t("prd.loss.scrap")}</h2>
            <table><tbody>{losses.scrap.map((r) => <tr key={r.reason}><td>{reasonLabel(r.reason)}</td><td>{fmtNum(r.value)} kg</td><td>{fmtPct(r.pct, 0)}</td></tr>)}</tbody></table>
          </div>
        </div>
      )}
      <footer>Asia/Dubai · {t("prd.description")}</footer>
    </div>
  );
}
