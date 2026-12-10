import { ArrowDownToLine, History, Radio, Rows3 } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Modal } from "../../../components/ui/dialog";
import { DataState } from "../../../components/ui/async-state";
import { Tip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { downloadRowsCsv } from "../../../lib/export";
import { useIsMobile } from "../../procurement/hooks/use-media";
import { useMachine } from "../hooks";
import { famLabel, MachineStateChip, ProgressBar, reasonLabel, SoonButton, stateLabel, Widget } from "../components";
import { attainment, DAY, fmtDuration, fmtNum, fmtPct, fmtQty, fmtTime, MIN } from "../lib/production";
import { t } from "../i18n";
import { MACHINE_STATES, type MachineSnapshot } from "../types";

const NO_SIGNAL_MIN = 10;
export const noSignal = (m: MachineSnapshot, now: number) => m.telemetryAvailable !== false && now - new Date(m.lastSignalAt).getTime() > NO_SIGNAL_MIN * MIN;
const minutesIn = (m: MachineSnapshot, now: number) => (now - new Date(m.stateSince).getTime()) / MIN;
/** Down first (longest first), then setup / maintenance / idle, running last. */
export const sortMachines = (ms: MachineSnapshot[], now: number) =>
  [...ms].sort((a, b) => MACHINE_STATES.indexOf(a.state) - MACHINE_STATES.indexOf(b.state) || minutesIn(b, now) - minutesIn(a, now));

export function MachineBoard({ machines, isPending, isError, onRetry, now, filter, onFilter, onOpen, targeted }: {
  machines?: MachineSnapshot[];
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
  now: number;
  filter: "all" | "stopped";
  onFilter: (f: "all" | "stopped") => void;
  onOpen: (id: string) => void;
  targeted?: boolean;
}) {
  const all = machines ?? [];
  const shown = sortMachines(filter === "stopped" ? all.filter((m) => m.state !== "running") : all, now);
  const stopped = all.filter((m) => m.state !== "running").length;
  const exportCsv = () => downloadRowsCsv(
    "machine-status",
    ["Machine", "Family", "State", "Reason", "Since", "Minutes in state", "Speed", "Unit/h", "Work order", "Produced", "Planned", "Last signal"],
    shown.map((m) => [m.name, famLabel(m.family), stateLabel(m.state), reasonLabel(m.reason), m.stateSince, String(Math.round(minutesIn(m, now))), String(m.speed), m.unit, m.currentWo?.no ?? "", String(m.currentWo?.producedQty ?? ""), String(m.currentWo?.plannedQty ?? ""), m.lastSignalAt]),
  );
  return (
    <Widget
      id="prd-machines" icon={Rows3} title={t("prd.m.title")} className={targeted ? "is-targeted" : undefined}
      isPending={isPending && !machines} isError={isError && !machines} onRetry={onRetry}
      actions={
        <>
          <div className="segment" role="radiogroup" aria-label={t("prd.m.title")}>
            {(["all", "stopped"] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={filter === k} data-state={filter === k ? "active" : undefined} onClick={() => onFilter(k)}>
                {t(k === "all" ? "prd.m.all" : "prd.m.stopped")} <span className="tabular-nums opacity-70">{k === "all" ? all.length : stopped}</span>
              </button>
            ))}
          </div>
          <Button size="sm" variant="outline" onClick={exportCsv} disabled={!shown.length}><ArrowDownToLine size={13} /><span className="max-sm:sr-only">{t("prd.exportCsv")}</span></Button>
        </>
      }
    >
      {shown.length === 0 ? <p className="prd-empty">{t("prd.m.empty")}</p> : (
        <ul className="prd-board">
          {shown.map((m) => <li key={m.id}><MachineCard m={m} now={now} onOpen={() => onOpen(m.id)} /></li>)}
        </ul>
      )}
    </Widget>
  );
}

export function MachineCard({ m, now, onOpen, tv }: { m: MachineSnapshot; now: number; onOpen?: () => void; tv?: boolean }) {
  const lost = noSignal(m, now);
  const off = !m.onShift;
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="prd-mc-name">{m.name}</p>
          <p className="prd-mc-sub">{m.id} · {famLabel(m.family)}</p>
        </div>
        {m.recordedStatus ? <span className="status-badge">{m.recordedStatus}</span> : <MachineStateChip state={m.state} offShift={off} />}
      </div>
      {m.state !== "running" && !off && m.reason && (
        <p className="prd-mc-reason">{reasonLabel(m.reason)} · {fmtDuration(minutesIn(m, now))}</p>
      )}
      {m.currentWo ? (
        <div className="prd-mc-wo">
          <p className="truncate"><b className="font-medium">{m.currentWo.no}</b> <span className="text-muted-foreground">· {m.currentWo.product}</span></p>
          <ProgressBar produced={m.currentWo.producedQty} planned={m.currentWo.plannedQty} label={`${m.currentWo.no} progress`} />
          <p className="prd-mc-meta">{fmtQty(m.currentWo.producedQty, m.unit)} / {fmtQty(m.currentWo.plannedQty, m.unit)}</p>
        </div>
      ) : <p className="prd-mc-meta mt-3">{m.telemetryAvailable === false ? "Machine status · execution data pending" : t("prd.m.noWo")}</p>}
      <div className="prd-mc-foot">
        <span>{m.state === "running" && m.telemetryAvailable !== false ? t("prd.m.speed", { speed: fmtNum(m.speed, m.unit === "kg" ? 0 : 1), unit: m.unit }) : "—"}</span>
        <span>{t("prd.m.inState", { state: off ? t("prd.m.offShift") : stateLabel(m.state), dur: fmtDuration(minutesIn(m, now)) })}</span>
      </div>
      {lost && (
        <Tip label={t("prd.m.noSignalHint", { time: fmtTime(m.lastSignalAt) })}>
          <span className="prd-nosignal"><Radio size={11} />{t("prd.m.noSignal")}</span>
        </Tip>
      )}
    </>
  );
  const cls = cn("prd-mc", `state-${off ? "off" : m.state}`, lost && "has-nosignal", tv && "is-tv");
  return onOpen ? <button type="button" className={cls} onClick={onOpen} aria-label={`${m.name}: ${off ? t("prd.m.offShift") : stateLabel(m.state)}`}>{body}</button> : <div className={cls}>{body}</div>;
}

/** Side sheet: today's run/idle/down bands and the stop list. */
export function MachineSheet({ id, onClose, now }: { id: string | null; onClose: () => void; now: number }) {
  const mobile = useIsMobile();
  const q = useMachine(id);
  const m = q.data;
  return (
    <Modal open={!!id} onOpenChange={(o) => !o && onClose()} title={m?.name ?? id ?? ""} description={m ? `${m.id} · ${famLabel(m.family)}` : undefined} side sheet={mobile}>
      {q.isError ? <DataState error onRetry={() => q.refetch()} /> : !m ? <div className="skeleton h-48" /> : (
        <div className="prd-sheet">
          <div className="flex flex-wrap items-center gap-2">
            {m.recordedStatus ? <span className="status-badge">{m.recordedStatus}</span> : <MachineStateChip state={m.state} offShift={!m.onShift} />}
            <span className="text-sm text-muted-foreground">{m.reason && m.state !== "running" ? `${reasonLabel(m.reason)} · ` : ""}{fmtDuration(minutesIn(m, now))}</span>
            {noSignal(m, now) && <span className="prd-nosignal is-inline"><Radio size={11} />{t("prd.m.noSignal")}</span>}
          </div>
          {m.telemetryAvailable === false ? <p className="text-sm text-muted-foreground">Recorded machine status. Output and execution data will connect in later milestones.</p> : <dl className="proc-meta is-plain">
            <div><dt>{t("prd.m.today")}</dt><dd>{fmtNum(m.todayKg)} kg <span className="text-muted-foreground">/ {fmtNum(m.todayPlannedKg)} kg · {fmtPct(attainment(m.todayKg, m.todayPlannedKg), 0)}</span></dd></div>
            <div><dt>{t("prd.wo.rate")}</dt><dd>{m.state === "running" ? t("prd.m.speed", { speed: fmtNum(m.speed, 1), unit: m.unit }) : "—"}</dd></div>
            {m.currentWo && <div className="col-span-full"><dt>{t("prd.wo.col.wo")}</dt><dd>{m.currentWo.no} · {m.currentWo.product}<ProgressBar produced={m.currentWo.producedQty} planned={m.currentWo.plannedQty} /></dd></div>}
          </dl>}
          <section>
            <h3 className="prd-h3">{t("prd.m.timeline")}</h3>
            <Timeline dayStart={new Date(m.dayStart).getTime()} bands={m.timeline} />
          </section>
          <section>
            <h3 className="prd-h3">{t("prd.m.stops")}</h3>
            {m.stops.length === 0 ? <p className="text-sm text-muted-foreground">{t("prd.m.noStops")}</p> : (
              <ul className="prd-stops">
                {m.stops.map((s) => (
                  <li key={s.id}>
                    <span className={cn("prd-dot", `state-${s.state}`)} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{reasonLabel(s.reason)}</span>
                      <span className="text-xs text-muted-foreground">{fmtTime(s.from)} – {s.to ? fmtTime(s.to) : t("prd.m.ongoing")} · {stateLabel(s.state)}</span>
                    </span>
                    <span className="tabular-nums">{fmtDuration(s.minutes)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <SoonButton icon={History}>{t("prd.m.history")}</SoonButton>
        </div>
      )}
    </Modal>
  );
}

function Timeline({ dayStart, bands }: { dayStart: number; bands: { state: string; reason: string | null; from: string; to: string }[] }) {
  const pos = (iso: string) => ((new Date(iso).getTime() - dayStart) / DAY) * 100;
  const ticks = [0, 4, 8, 12, 16, 20, 24];
  return (
    <div className="prd-timeline">
      <div className="prd-timeline-track" role="img" aria-label={t("prd.m.timeline")}>
        {bands.map((b, i) => (
          <Tip key={i} label={`${b.reason === "off_shift" ? t("prd.m.offShift") : stateLabel(b.state as never)}${b.reason && b.reason !== "off_shift" ? ` · ${reasonLabel(b.reason as never)}` : ""} · ${fmtTime(b.from)}–${fmtTime(b.to)}`}>
            <span className={cn("prd-band", `state-${b.reason === "off_shift" ? "off" : b.state}`)} style={{ insetInlineStart: `${pos(b.from)}%`, inlineSize: `${Math.max(pos(b.to) - pos(b.from), 0.3)}%` }} />
          </Tip>
        ))}
      </div>
      <div className="prd-timeline-ticks" aria-hidden="true">
        {ticks.map((h) => <span key={h} style={{ insetInlineStart: `${(h / 24) * 100}%` }}>{String((7 + h) % 24).padStart(2, "0")}</span>)}
      </div>
      <div className="chart-legend mt-3">
        {(["running", "idle", "setup", "maintenance", "down"] as const).map((s) => <span key={s}><i className={cn("prd-dot", `state-${s}`)} />{stateLabel(s)}</span>)}
        <span><i className="prd-dot state-off" />{t("prd.m.offShift")}</span>
      </div>
    </div>
  );
}
