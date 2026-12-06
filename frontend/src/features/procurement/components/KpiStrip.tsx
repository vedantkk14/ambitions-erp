import type { LucideIcon } from "lucide-react";
import { cn } from "../../../lib/utils";

export interface KpiTile {
  key: string;
  label: string;
  value: string | number | undefined;
  icon?: LucideIcon;
  tone?: "default" | "warning" | "danger";
  active?: boolean;
  onClick?: () => void;
}

/** Compact KPI row for list pages (the full KpiCard is used on the dashboard). */
export function KpiStrip({ tiles, loading }: { tiles: KpiTile[]; loading?: boolean }) {
  return (
    <div className="proc-kpi-strip">
      {tiles.map(({ key, label, value, icon: Icon, tone = "default", active, onClick }) => {
        const body = (
          <>
            <span className="proc-kpi-label">{Icon && <Icon size={13} aria-hidden="true" />}{label}</span>
            <span className="proc-kpi-value">{loading || value === undefined ? <span className="skeleton inline-block h-5 w-10" /> : value}</span>
          </>
        );
        return onClick ? (
          <button key={key} type="button" onClick={onClick} aria-pressed={active} className={cn("proc-kpi-tile", `tone-${tone}`, active && "is-active")}>{body}</button>
        ) : (
          <div key={key} className={cn("proc-kpi-tile", `tone-${tone}`)}>{body}</div>
        );
      })}
    </div>
  );
}
