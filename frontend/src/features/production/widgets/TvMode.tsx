import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pause, Play, X } from "lucide-react";
import { useKpis, useMachines, useNow, useWorkOrders } from "../hooks";
import { fmtDue, fmtQty, fmtTime } from "../lib/production";
import { MachineCard, sortMachines } from "./MachineBoard";
import { KpiRow } from "./KpiRow";
import { ProgressBar } from "../components";
import { t } from "../i18n";
import type { ProdFilters } from "../types";

const ROTATE_MS = 20_000;
const SECTIONS = ["kpis", "machines", "late"] as const;

/** Fullscreen, dark, large-type shop-floor view: KPIs → machine board → late WOs, rotating every 20 s. Esc exits. */
export function TvMode({ filters, onClose }: { filters: ProdFilters; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const now = useNow(15_000);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const kpis = useKpis(filters);
  const machines = useMachines(filters);
  const late = useWorkOrders(filters, "atrisk");

  useEffect(() => {
    const el = ref.current;
    el?.requestFullscreen?.().catch(() => { /* fullscreen refused — the overlay still covers the page */ });
    el?.focus();
    const onFs = () => { if (!document.fullscreenElement) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("fullscreenchange", onFs);
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [onClose]);

  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => setIndex((i) => (i + 1) % SECTIONS.length), ROTATE_MS);
    return () => window.clearInterval(id);
  }, [paused]);

  const section = SECTIONS[index];
  const lateRows = (late.data?.results ?? []).filter((w) => w.risk === "late");
  return createPortal(
    <div ref={ref} className="prd-tv dark" role="dialog" aria-modal="true" aria-label={t("prd.tv.title")} tabIndex={-1}>
      <header className="prd-tv-head">
        <div>
          <p className="prd-tv-eyebrow">Ambitions Metal Products · Dubai Investment Park</p>
          <h2>{t(section === "kpis" ? "prd.tv.title" : section === "machines" ? "prd.m.title" : "prd.tv.late")}</h2>
        </div>
        <div className="flex items-center gap-4">
          <ol className="prd-tv-dots" aria-label={t("prd.tv.section", { n: index + 1, total: SECTIONS.length })}>
            {SECTIONS.map((s, i) => (
              <li key={s}><button type="button" aria-current={i === index ? "step" : undefined} aria-label={String(i + 1)} onClick={() => setIndex(i)} /></li>
            ))}
          </ol>
          <span className="prd-tv-clock">{fmtTime(now)} <small>GST</small></span>
          <button type="button" className="prd-tv-btn" onClick={() => setPaused((p) => !p)} aria-label={t(paused ? "prd.tv.play" : "prd.tv.pause")}>{paused ? <Play size={20} /> : <Pause size={20} />}</button>
          <button type="button" className="prd-tv-btn" onClick={onClose} aria-label={t("prd.tv.exit")}><X size={22} /></button>
        </div>
      </header>
      <div className="prd-tv-body" key={section}>
        {section === "kpis" && <KpiRow data={kpis.data} isPending={kpis.isPending} isError={kpis.isError} onRetry={() => kpis.refetch()} filters={filters} active={null} onSelect={() => undefined} />}
        {section === "machines" && (
          <ul className="prd-board is-tv">
            {sortMachines(machines.data?.results ?? [], now).map((m) => <li key={m.id}><MachineCard m={m} now={now} tv /></li>)}
          </ul>
        )}
        {section === "late" && (lateRows.length === 0 ? <p className="prd-tv-empty">{t("prd.tv.noLate")}</p> : (
          <ul className="prd-tv-late">
            {lateRows.map((w) => (
              <li key={w.id}>
                <span className="prd-tv-wo">{w.no}</span>
                <span className="min-w-0 flex-1"><span className="block truncate">{w.product}</span><span className="prd-tv-muted">{w.lineName} · {t("prd.wo.col.due")} {fmtDue(w.due)}</span></span>
                <span className="w-64"><ProgressBar produced={w.producedQty} planned={w.plannedQty} /><span className="prd-tv-muted">{fmtQty(w.producedQty, w.unit)} / {fmtQty(w.plannedQty, w.unit)}</span></span>
              </li>
            ))}
          </ul>
        ))}
      </div>
      <div className="prd-tv-progress" aria-hidden="true"><span key={`${index}-${paused}`} className={paused ? "is-paused" : undefined} /></div>
    </div>,
    document.body,
  );
}
