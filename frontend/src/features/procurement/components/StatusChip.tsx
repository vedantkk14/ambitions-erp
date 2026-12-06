import { cn } from "../../../lib/utils";

export type Tone = "neutral" | "info" | "warning" | "success" | "danger" | "accent";

/** Reuses the dashboard's `.status-badge` palette; neutral/accent are added in procurement.css. */
const TONE_CLASS: Record<Tone, string> = {
  neutral: "status-neutral",
  info: "status-production",
  warning: "status-qc",
  success: "status-dispatched",
  danger: "status-delayed",
  accent: "status-accent",
};

/** Default tone per status label. */
export const STATUS_TONE: Record<string, Tone> = {
  Active: "success", "On hold": "warning", Blacklisted: "danger", Rejected: "danger",
  "Partially received": "info", Closed: "neutral",
  Preferred: "accent", Expired: "danger", Expiring: "warning",
};

export function StatusChip({ status, label, tone, className }: { status: string; label?: string; tone?: Tone; className?: string }) {
  return (
    <span className={cn("status-badge proc-chip", TONE_CLASS[tone ?? STATUS_TONE[status] ?? "neutral"], className)}>
      <i aria-hidden="true" />
      {label ?? status}
    </span>
  );
}
