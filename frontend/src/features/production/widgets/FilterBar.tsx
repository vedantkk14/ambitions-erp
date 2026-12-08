import { useLayoutEffect, useRef, useState } from "react";
import { useIsFetching, useQuery } from "@tanstack/react-query";
import { RotateCw, SlidersHorizontal, X } from "lucide-react";
import { Modal } from "../../../components/ui/dialog";
import { Button } from "../../../components/ui/button";
import { Tip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { useIsMobile } from "../../procurement/hooks/use-media";
import { firstDataDay, MACHINE_OPTIONS } from "../api";
import { famLabel } from "../components";
import { businessDay, fmtTime, RANGE_KEYS } from "../lib/production";
import { t, type I18nKey } from "../i18n";
import { FAMILIES, type ProdFilters } from "../types";
import { useMockProduction } from "../api/engineering";
import { realMachines } from "../api/machines";

function useMachineOptions() {
  const query = useQuery({ queryKey: ["production", "machine-options"], queryFn: () => realMachines({}), enabled: !useMockProduction, staleTime: 30_000 });
  return useMockProduction ? MACHINE_OPTIONS : query.data?.results ?? [];
}

type Patch = Record<string, string | null | undefined>;

/** Sticky, URL-synced filters. Collapses to a summary chip + bottom sheet below 768px. */
export function FilterBar({ filters, setFilters, updatedAt, onRefresh, now }: {
  filters: ProdFilters;
  setFilters: (p: Patch) => void;
  updatedAt: number;
  onRefresh: () => void;
  now: number;
}) {
  const mobile = useIsMobile();
  const machineOptions = useMachineOptions();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const fetching = useIsFetching({ queryKey: ["production"] }) > 0;

  // Stick just below the (sticky) top navigation, whatever its height at this breakpoint.
  useLayoutEffect(() => {
    const nav = document.querySelector<HTMLElement>(".top-nav");
    const el = ref.current;
    if (!nav || !el) return;
    const update = () => el.style.setProperty("--prd-sticky", `${(parseFloat(getComputedStyle(nav).top) || 0) + nav.offsetHeight + 8}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(nav);
    return () => ro.disconnect();
  }, []);

  const active = [filters.shift !== "all", !!filters.line, !!filters.family].filter(Boolean).length;
  const summary = [
    rangeLabel(filters),
    filters.shift === "all" ? null : t(`prd.shift.${filters.shift}` as I18nKey),
    filters.line ? machineOptions.find((m) => m.id === filters.line)?.name : filters.family ? famLabel(filters.family) : null,
  ].filter(Boolean).join(" · ");

  const updated = (
    <span className="prd-updated">
      <Tip label={t("prd.autoRefresh")}><span tabIndex={0}>{t("prd.updated", { time: updatedAt ? fmtTime(updatedAt) : "—" })}</span></Tip>
      <span aria-hidden="true">·</span>
      <button type="button" onClick={onRefresh} disabled={fetching}>
        <RotateCw size={12} className={fetching ? "animate-spin" : undefined} />{t("prd.refresh")}
      </button>
    </span>
  );

  return (
    <div ref={ref} className="prd-filterbar no-print" role="region" aria-label={t("prd.f.label")}>
      {mobile ? (
        <>
          <button type="button" className="prd-filter-chip" onClick={() => setOpen(true)} aria-haspopup="dialog">
            <SlidersHorizontal size={14} />
            <span className="truncate">{summary}</span>
            {active > 0 && <span className="count-chip">{active}</span>}
          </button>
          {updated}
          <Modal open={open} onOpenChange={setOpen} title={t("prd.f.label")} sheet>
            <Controls filters={filters} setFilters={setFilters} now={now} stacked />
            <div className="mt-6 flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setFilters(RESET)}>{t("prd.f.reset")}</Button>
              <Button className="flex-1" onClick={() => setOpen(false)}>{t("prd.f.apply")}</Button>
            </div>
          </Modal>
        </>
      ) : (
        <>
          <Controls filters={filters} setFilters={setFilters} now={now} />
          {active > 0 && <Button size="sm" variant="ghost" onClick={() => setFilters(RESET)}><X size={13} />{t("prd.f.reset")}</Button>}
          {updated}
        </>
      )}
    </div>
  );
}

export const RESET: Patch = { range: null, from: null, to: null, shift: null, line: null, family: null, wo: null, board: null };

export function rangeLabel(f: ProdFilters) {
  if (f.range === "custom" && f.from) return f.to && f.to !== f.from ? `${f.from} → ${f.to}` : f.from;
  return t(`prd.range.${f.range}` as I18nKey);
}

function Controls({ filters, setFilters, now, stacked }: { filters: ProdFilters; setFilters: (p: Patch) => void; now: number; stacked?: boolean }) {
  const today = businessDay(now);
  const lines = useMachineOptions().filter((m) => !filters.family || m.family === filters.family);
  return (
    <div className={cn("prd-controls", stacked && "is-stacked")}>
      <div className="prd-field">
        {stacked && <span className="prd-field-label">{t("prd.f.date")}</span>}
        <div className="segment prd-range" role="radiogroup" aria-label={t("prd.f.date")}>
          {RANGE_KEYS.map((k) => (
            <button
              key={k} type="button" role="radio" aria-checked={filters.range === k} data-state={filters.range === k ? "active" : undefined}
              onClick={() => setFilters({ range: k === "today" ? null : k, ...(k === "custom" ? { from: filters.from ?? today, to: filters.to ?? today } : { from: null, to: null }) })}
            >
              {t(`prd.range.${k}` as I18nKey)}
            </button>
          ))}
        </div>
      </div>
      {filters.range === "custom" && (
        <div className="prd-dates">
          <label className="prd-field">
            <span className="prd-field-label">{t("prd.f.from")}</span>
            <input type="date" className="prd-select" value={filters.from ?? today} min={firstDataDay()} max={today} onChange={(e) => setFilters({ from: e.target.value || today })} />
          </label>
          <label className="prd-field">
            <span className="prd-field-label">{t("prd.f.to")}</span>
            <input type="date" className="prd-select" value={filters.to ?? today} max={today} min={filters.from ?? firstDataDay()} onChange={(e) => setFilters({ to: e.target.value || today })} />
          </label>
        </div>
      )}
      <label className="prd-field">
        <span className={cn("prd-field-label", !stacked && "sr-only")}>{t("prd.f.shift")}</span>
        <select className="prd-select" value={filters.shift} onChange={(e) => setFilters({ shift: e.target.value === "all" ? null : e.target.value })}>
          <option value="all">{t("prd.f.allShifts")}</option>
          <option value="day">{t("prd.shift.dayHours")}</option>
          <option value="night">{t("prd.shift.nightHours")}</option>
        </select>
      </label>
      <label className="prd-field">
        <span className={cn("prd-field-label", !stacked && "sr-only")}>{t("prd.f.family")}</span>
        <select
          className="prd-select" value={filters.family ?? ""}
          onChange={(e) => {
            const family = e.target.value || null;
            const keepLine = filters.line && (!family || MACHINE_OPTIONS.find((m) => m.id === filters.line)?.family === family);
            setFilters({ family, line: keepLine ? filters.line : null });
          }}
        >
          <option value="">{t("prd.f.allFamilies")}</option>
          {FAMILIES.map((f) => <option key={f} value={f}>{famLabel(f)}</option>)}
        </select>
      </label>
      <label className="prd-field">
        <span className={cn("prd-field-label", !stacked && "sr-only")}>{t("prd.f.line")}</span>
        <select className="prd-select" value={filters.line ?? ""} onChange={(e) => setFilters({ line: e.target.value || null })}>
          <option value="">{t("prd.f.allLines")}</option>
          {lines.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
    </div>
  );
}
