import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { AlertCircle, CalendarOff, RotateCcw } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Tip } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import { StatusChip, type Tone } from "../procurement/components/StatusChip";
import { fmtPct, progress } from "./lib/production";
import { t, type I18nKey } from "./i18n";
import type { ClosedReason, Family, MachineState, Risk, StopReason, ScrapReason, WoStatus } from "./types";

export const famLabel = (f: Family) => t(`prd.fam.${f}` as I18nKey);
export const reasonLabel = (r: StopReason | ScrapReason | "other" | null | undefined) => (r ? t(`prd.reason.${r}` as I18nKey) : "");
export const stateLabel = (s: MachineState) => t(`prd.m.state.${s}` as I18nKey);

/** Card shell for one widget: own skeleton and error/retry so one failure never blanks the page. */
export function Widget({ id, title, icon: Icon, actions, sub, isPending, isError, onRetry, className, children, bodyClass }: {
  id: string;
  title: string;
  icon: LucideIcon;
  actions?: ReactNode;
  sub?: ReactNode;
  isPending?: boolean;
  isError?: boolean;
  onRetry?: () => void;
  className?: string;
  bodyClass?: string;
  children?: ReactNode;
}) {
  return (
    <section id={id} className={cn("dashboard-card prd-widget", className)} aria-labelledby={`${id}-title`} aria-busy={isPending || undefined}>
      <div className="card-heading prd-widget-head">
        <div>
          <span className="card-icon"><Icon size={14} /></span>
          <h2 id={`${id}-title`}>{title}</h2>
          {sub && <span className="prd-sub">{sub}</span>}
        </div>
        {actions && <div className="prd-widget-actions">{actions}</div>}
      </div>
      <div className={cn("prd-widget-body", bodyClass)}>
        {isError ? (
          <div className="prd-error" role="alert">
            <AlertCircle size={20} className="text-accent" />
            <p>{t("prd.error")}</p>
            {onRetry && <Button size="sm" variant="outline" onClick={onRetry}><RotateCcw size={13} />{t("prd.retry")}</Button>}
          </div>
        ) : isPending ? (
          <div role="status" aria-label={title}>
            <div className="skeleton h-4 w-1/3" />
            <div className="skeleton mt-4 h-40 w-full" />
            <span className="sr-only">Loading…</span>
          </div>
        ) : children}
      </div>
    </section>
  );
}

/** "No production scheduled" — shown instead of zeros. */
export function ClosedState({ reason }: { reason: Exclude<ClosedReason, null> }) {
  return (
    <div className="prd-closed">
      <CalendarOff size={22} aria-hidden="true" />
      <p className="font-medium">{t(reason === "no_data" ? "prd.noData" : "prd.closed.title")}</p>
      {reason !== "no_data" && <p className="text-xs text-muted-foreground">{t(reason === "friday" ? "prd.closed.friday" : "prd.closed.no_shift")}</p>}
    </div>
  );
}

/** Link to a page that doesn't exist yet: disabled, with a "Coming soon" tooltip. */
export function SoonButton({ children, icon: Icon, size = "sm" }: { children: ReactNode; icon?: LucideIcon; size?: "sm" | "default" }) {
  return (
    <Tip label={t("prd.soon")}>
      <span tabIndex={0} className="prd-soon" aria-disabled="true">
        <Button size={size} variant="outline" disabled tabIndex={-1} aria-label={`${typeof children === "string" ? children : ""} — ${t("prd.soon")}`}>
          {Icon && <Icon size={13} />}{children}
        </Button>
      </span>
    </Tip>
  );
}

const STATE_TONE: Record<MachineState, Tone> = { running: "success", idle: "neutral", down: "danger", setup: "info", maintenance: "warning" };
export function MachineStateChip({ state, offShift }: { state: MachineState; offShift?: boolean }) {
  return <StatusChip status={state} tone={offShift ? "neutral" : STATE_TONE[state]} label={offShift ? t("prd.m.offShift") : stateLabel(state)} />;
}
const RISK_TONE: Record<Risk, Tone> = { on_track: "success", at_risk: "warning", late: "danger" };
export function RiskChip({ risk }: { risk: Risk | null }) {
  if (!risk) return <span className="text-muted-foreground">—</span>;
  return <StatusChip status={risk} tone={RISK_TONE[risk]} label={t(`prd.risk.${risk}` as I18nKey)} />;
}
const WO_TONE: Record<WoStatus, Tone> = { planned: "neutral", released: "accent", in_progress: "info", on_hold: "warning", qc: "warning", completed: "success" };
export function WoStatusChip({ status }: { status: WoStatus }) {
  return <StatusChip status={status} tone={WO_TONE[status]} label={t(`prd.wo.status.${status}` as I18nKey)} />;
}

/** Produced ÷ planned; overruns are shown (bar full + "+x% over plan"), planned 0 → "—". */
export function ProgressBar({ produced, planned, label }: { produced: number; planned: number; label?: string }) {
  const p = progress(produced, planned);
  const over = p !== null && p > 1;
  return (
    <div className="prd-progress">
      <div className="prd-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p === null ? undefined : Math.round(p * 100)} aria-label={label}>
        <span className={cn(over && "is-over")} style={{ inlineSize: `${Math.min(p ?? 0, 1) * 100}%` }} />
      </div>
      <span className={cn("prd-progress-pct", over && "text-positive")}>{p === null ? "—" : fmtPct(p, 0)}</span>
    </div>
  );
}

export const SEVERITY_TONE = { high: "danger", medium: "warning", low: "neutral" } as const;
