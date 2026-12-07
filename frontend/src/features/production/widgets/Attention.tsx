import { BellRing, ChevronRight, PackageSearch } from "lucide-react";
import { cn } from "../../../lib/utils";
import { reasonLabel, SoonButton, Widget } from "../components";
import { fmtDuration, MIN } from "../lib/production";
import { t, type I18nKey } from "../i18n";
import type { AttentionItem, AttentionResponse } from "../types";

export function attentionText(i: AttentionItem) {
  const v = { ...i.vars };
  if (i.kind === "machine_down") v.reason = reasonLabel(String(v.reason) as never);
  if (i.kind === "shift_below") v.shift = t(`prd.shift.${v.shift}` as I18nKey);
  const text = t(`prd.att.${i.kind}` as I18nKey, v);
  return i.kind === "shift_below" && v.current ? `${text} (${t("prd.att.shiftCurrent")})` : text;
}
export function age(since: string, now: number) {
  const m = (now - new Date(since).getTime()) / MIN;
  return m >= 0 ? t("prd.att.ago", { dur: fmtDuration(m) }) : t("prd.att.in", { dur: fmtDuration(-m) });
}

/** Down machines, late WOs, material not ready, QC holds, shifts below 80% of plan — each with severity, age and an action. */
export function Attention({ data, isPending, isError, onRetry, now, onMachine, onWo, onChart, canDrill }: {
  data?: AttentionResponse;
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
  now: number;
  onMachine: (id: string) => void;
  onWo: (id: string) => void;
  onChart: () => void;
  /** Director view has no machine/WO detail. */
  canDrill: boolean;
}) {
  const items = data?.items ?? [];
  return (
    <Widget
      id="prd-attention" icon={BellRing} title={t("prd.att.title")} className="prd-attention" bodyClass="prd-flush"
      sub={data ? <span className={cn("count-chip", items.some((i) => i.severity === "high") && "is-alert")}>{items.length}</span> : undefined}
      isPending={isPending && !data} isError={isError && !data} onRetry={onRetry}
    >
      {items.length === 0 ? <p className="prd-empty px-6">{t("prd.att.none")}</p> : (
        <ul className="prd-att-list">
          {items.map((i) => {
            const action = i.kind === "shift_below" ? onChart
              : !canDrill || !i.ref ? null
              : i.kind === "machine_down" ? () => onMachine(i.ref!) : () => onWo(i.ref!);
            const content = (
              <>
                <span className={cn("prd-sev", `sev-${i.severity}`)} aria-label={t(`prd.att.${i.severity}` as I18nKey)} />
                <span className="min-w-0 flex-1">
                  <span className="prd-att-text">{attentionText(i)}</span>
                  <span className="prd-att-age">{t(`prd.att.${i.severity}` as I18nKey)} · {age(i.since, now)}</span>
                </span>
                {action && <ChevronRight size={14} className="shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />}
              </>
            );
            return (
              <li key={i.id}>
                {action ? <button type="button" className="prd-att-row" onClick={action}>{content}</button> : <div className="prd-att-row">{content}</div>}
                {i.kind === "material" && <div className="prd-att-extra"><SoonButton icon={PackageSearch}>{t("prd.att.request")}</SoonButton></div>}
              </li>
            );
          })}
        </ul>
      )}
    </Widget>
  );
}
