import { useCallback, useEffect, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Check, MonitorPlay, Printer } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/ui/button";
import { DevRoleSwitcher } from "../procurement/components/DevRoleSwitcher";
import { Banner } from "../procurement/components/Field";
import { useMe } from "../procurement/hooks/use-me";
import { prodDevFlags } from "./api";
import { CLOCK_EVENT, useAttention, useKpis, useLosses, useMachines, useNow, useProdFilters, useRefreshProduction, useSeries, useWorkOrders } from "./hooks";
import { fmtTime, MIN } from "./lib/production";
import { FilterBar, RESET } from "./widgets/FilterBar";
import { KPI_TARGET, KpiRow, type KpiKey } from "./widgets/KpiRow";
import { OutputChart } from "./widgets/OutputChart";
import { MachineBoard, MachineSheet } from "./widgets/MachineBoard";
import { WO_TABS, WoSheet, WorkOrders, type WoTab } from "./widgets/WorkOrders";
import { Losses, type LossTab } from "./widgets/Losses";
import { Attention } from "./widgets/Attention";
import { TvMode } from "./widgets/TvMode";
import { PrintReport } from "./widgets/PrintReport";
import { t } from "./i18n";
import "../procurement/procurement.css";
import "./production.css";

const STALE_MS = 5 * MIN;
const SUPERVISOR_KEY = "prd-supervisor-defaults";

export function ProductionDashboard() {
  const { me, can } = useMe();
  const canMachines = can("production.machines");
  const showValue = can("production.cost");
  const [filters, setFilters, params] = useProdFilters();
  const now = useNow();
  const refresh = useRefreshProduction();
  const [machineId, setMachineId] = useState<string | null>(null);
  const [woId, setWoId] = useState<string | null>(null);
  const [tv, setTv] = useState(false);
  const [supervisorNote, setSupervisorNote] = useState(false);

  const kpiParam = params.get("kpi") as KpiKey | null;
  const woTab = (WO_TABS as readonly string[]).includes(params.get("wo") ?? "") ? (params.get("wo") as WoTab) : "inprogress";
  const board = params.get("board") === "stopped" ? "stopped" : "all";
  const lossTab = (["downtime", "scrap"].includes(params.get("loss") ?? "") ? params.get("loss") : null) as LossTab | null;

  const kpis = useKpis(filters);
  const series = useSeries(filters);
  const losses = useLosses(filters);
  const attention = useAttention(filters);
  const machines = useMachines(filters, canMachines);
  const wos = useWorkOrders(filters, woTab, canMachines);

  // Supervisors start on their own line and shift (once per session; "Reset filters" then sticks).
  useEffect(() => {
    if (me?.role !== "supervisor" || !me.lineId) return;
    try { if (sessionStorage.getItem(SUPERVISOR_KEY)) return; sessionStorage.setItem(SUPERVISOR_KEY, "1"); } catch { /* storage disabled */ }
    if (!params.get("line") && !params.get("shift")) {
      setFilters({ line: me.lineId, shift: me.shift ?? null });
      setSupervisorNote(true);
    }
  }, [me, params, setFilters]);

  const selectKpi = useCallback((k: KpiKey) => {
    const off = kpiParam === k;
    const target = KPI_TARGET[k];
    // Toggle: a second click clears the KPI focus and the widget filter it applied.
    setFilters(off ? { kpi: null, ...Object.fromEntries(Object.keys(target.patch).map((p) => [p, null])) } : { kpi: k, ...target.patch });
    if (!off) requestAnimationFrame(() => document.getElementById(target.widget)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
  }, [kpiParam, setFilters]);

  // Any loaded widget older than 5 minutes → amber banner.
  const asOfs = [kpis.data?.asOf, series.data?.asOf, losses.data?.asOf, attention.data?.asOf].filter(Boolean).map((s) => new Date(s!).getTime());
  const oldest = asOfs.length ? Math.min(...asOfs) : null;
  const stale = oldest !== null && now - oldest > STALE_MS;
  const targetWidget = kpiParam ? KPI_TARGET[kpiParam]?.widget : null;
  const noData = kpis.data?.closed === "no_data";

  return (
    <div className="prd-page">
      <DevRoleSwitcher roles={["admin", "director", "prod_manager", "supervisor"]}>
        <DevToggles />
      </DevRoleSwitcher>

      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <p className="text-sm text-muted-foreground">{t("prd.description")}</p>
        <div className="flex flex-wrap gap-2">
          {canMachines && <Button variant="outline" onClick={() => setTv(true)}><MonitorPlay size={15} />{t("prd.tv")}</Button>}
          <Button variant="outline" onClick={() => window.print()}><Printer size={15} />{t("prd.print")}</Button>
        </div>
      </div>

      <FilterBar filters={filters} setFilters={setFilters} now={now} updatedAt={kpis.dataUpdatedAt} onRefresh={() => void refresh()} />

      {stale && <Banner tone="warning">{t("prd.stale", { time: fmtTime(oldest!) })}</Banner>}
      {supervisorNote && <Banner tone="info" action={<Button size="sm" variant="ghost" onClick={() => setSupervisorNote(false)}>OK</Button>}>{t("prd.supervisorDefault")}</Banner>}
      {noData && <Banner tone="info" action={<Button size="sm" variant="outline" onClick={() => setFilters(RESET)}>{t("prd.f.reset")}</Button>}>{t("prd.noData")}</Banner>}

      <KpiRow data={kpis.data} isPending={kpis.isPending} isError={kpis.isError} onRetry={() => kpis.refetch()} filters={filters} active={kpiParam} onSelect={selectKpi} />

      <div className="prd-body">
        <aside className="prd-aside">
          <Attention
            data={attention.data} isPending={attention.isPending} isError={attention.isError} onRetry={() => attention.refetch()} now={now}
            canDrill={canMachines} onMachine={setMachineId} onWo={setWoId}
            onChart={() => document.getElementById("prd-output")?.scrollIntoView({ behavior: "smooth", block: "start" })}
          />
        </aside>
        <div className="prd-main">
          <OutputChart data={series.data} isPending={series.isPending} isError={series.isError} onRetry={() => series.refetch()} targeted={targetWidget === "prd-output"} />
          {canMachines && (
            <MachineBoard
              machines={machines.data?.results} isPending={machines.isPending} isError={machines.isError} onRetry={() => machines.refetch()} now={now}
              filter={board} onFilter={(b) => setFilters({ board: b === "all" ? null : b, kpi: kpiParam === "running" && b === "all" ? null : kpiParam })}
              onOpen={setMachineId} targeted={targetWidget === "prd-machines"}
            />
          )}
          {canMachines && (
            <WorkOrders
              data={wos.data} isPending={wos.isPending} isError={wos.isError} onRetry={() => wos.refetch()} now={now} showValue={showValue}
              tab={woTab} onTab={(k) => setFilters({ wo: k === "inprogress" ? null : k })} onOpen={setWoId} targeted={targetWidget === "prd-wos"}
            />
          )}
          <Losses
            data={losses.data} isPending={losses.isPending} isError={losses.isError} onRetry={() => losses.refetch()}
            tab={lossTab} onTab={(k) => setFilters({ loss: k })} targeted={targetWidget === "prd-losses"}
          />
        </div>
      </div>

      {canMachines && <MachineSheet id={machineId} onClose={() => setMachineId(null)} now={now} />}
      {canMachines && <WoSheet id={woId} onClose={() => setWoId(null)} showValue={showValue} />}
      {tv && <TvMode filters={filters} onClose={() => setTv(false)} />}
      <PrintReport filters={filters} kpis={kpis.data} series={series.data} losses={losses.data} machines={canMachines ? machines.data?.results : undefined} now={now} />
    </div>
  );
}

function DevToggles() {
  const qc = useQueryClient();
  const [, bump] = useState(0);
  const items = [
    { flag: prodDevFlags.failWidget, label: t("prd.dev.fail") },
    { flag: prodDevFlags.stale, label: t("prd.dev.stale") },
    { flag: prodDevFlags.friday, label: t("prd.dev.friday") },
  ];
  return (
    <>
      {items.map(({ flag, label }) => (
        <DropdownMenu.CheckboxItem
          key={label} className="dropdown-item" checked={flag.get()}
          onCheckedChange={(v) => { flag.set(v); bump((n) => n + 1); window.dispatchEvent(new Event(CLOCK_EVENT)); void qc.invalidateQueries({ queryKey: ["production"] }); }}
        >
          <span className="flex-1">{label}</span>{flag.get() && <Check size={14} />}
        </DropdownMenu.CheckboxItem>
      ))}
    </>
  );
}
