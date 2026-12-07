import { type ReactNode } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { ArrowLeft, Printer, RotateCcw } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { CardSkeleton, DataState } from "../../../components/ui/async-state";
import { Banner } from "./Field";
import { useSearchParams } from "../hooks/use-route";
import { formatDate } from "../lib/format";
import { t } from "../i18n";
import type { AuditEntry } from "../types";

export interface DetailTab { value: string; label: string; count?: number; content: ReactNode }

/**
 * Detail shell for documents and masters: back link, code + StatusChip, actions,
 * key facts, tabs (URL-synced) and an A4 print view.
 */
export function DocDetail({
  backHref, backLabel, code, title, status, badges, actions, primaryAction, banner,
  meta, tabs, printView, isPending, isError, onRetry,
}: {
  backHref: string;
  backLabel: string;
  code?: string;
  title?: string;
  status?: ReactNode;
  badges?: ReactNode;
  actions?: ReactNode;
  /** Shown as a sticky bottom bar on mobile. */
  primaryAction?: ReactNode;
  banner?: ReactNode;
  meta?: { label: string; value: ReactNode }[];
  tabs: DetailTab[];
  printView?: ReactNode;
  isPending?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const tab = tabs.some((x) => x.value === params.get("tab")) ? params.get("tab")! : tabs[0]?.value;

  if (isPending) return <div className="proc-page"><CardSkeleton /><CardSkeleton /></div>;
  if (isError) return <div className="dashboard-card"><DataState error onRetry={onRetry} title={t("errors.loadDoc")} /></div>;

  return (
    <div className="proc-page proc-detail">
      <a href={backHref} className="proc-back no-print"><ArrowLeft size={14} className="rtl:rotate-180" />{backLabel}</a>
      {banner}
      <section className="dashboard-card proc-detail-head">
        <div className="proc-detail-title">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {code && <span className="eyebrow text-muted-foreground">{code}</span>}
              {status}
              {badges}
            </div>
            <h2 className="proc-detail-h">{title}</h2>
          </div>
          <div className="proc-detail-actions no-print">
            {actions}
            <Button variant="outline" size="sm" onClick={() => window.print()}><Printer size={13} />{t("common.print")}</Button>
          </div>
        </div>
        {meta && meta.length > 0 && (
          <dl className="proc-meta">
            {meta.map((m) => <div key={m.label}><dt>{m.label}</dt><dd>{m.value}</dd></div>)}
          </dl>
        )}
      </section>

      <Tabs.Root value={tab} onValueChange={(v) => setParams({ tab: v === tabs[0].value ? null : v })} className="dashboard-card proc-detail-tabs">
        <Tabs.List className="proc-tabs no-print" aria-label={t("doc.sections")}>
          {tabs.map((x) => (
            <Tabs.Trigger key={x.value} value={x.value} className="proc-tab">
              {x.label}{x.count !== undefined && <span className="count-chip">{x.count}</span>}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {tabs.map((x) => <Tabs.Content key={x.value} value={x.value} className="proc-tab-panel">{x.content}</Tabs.Content>)}
      </Tabs.Root>

      {primaryAction && <div className="proc-sticky-actions no-print">{primaryAction}</div>}

      {printView && <div className="proc-print-view" aria-hidden="true">{printView}</div>}
    </div>
  );
}

export function AuditTrail({ entries }: { entries: AuditEntry[] }) {
  if (!entries.length) return <p className="py-6 text-center text-sm text-muted-foreground">{t("doc.noActivity")}</p>;
  return (
    <ol className="proc-audit">
      {entries.map((e) => (
        <li key={e.id}>
          <span className="proc-audit-dot" aria-hidden="true" />
          <div>
            <p className="text-[12px]"><b className="font-medium">{e.by}</b> · {e.action}</p>
            {e.note && <p className="text-[12px] text-muted-foreground">“{e.note}”</p>}
            <time dateTime={e.at} className="text-[11px] text-muted-foreground">{formatDate(e.at)} · {new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" }).format(new Date(e.at))}</time>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** "Updated by someone else — reload" banner for 409 responses. */
export function ConflictBanner({ onReload }: { onReload: () => void }) {
  return (
    <Banner tone="warning" action={<Button size="sm" variant="outline" onClick={onReload}><RotateCcw size={13} />{t("conflict.reload")}</Button>}>
      <p className="font-medium">{t("conflict.title")}</p>
      <p className="text-[12px]">{t("conflict.body")}</p>
    </Banner>
  );
}

/** Simple A4 print layout shared by every document. */
export function PrintSheet({ title, code, meta, children }: { title: string; code?: string; meta: { label: string; value: ReactNode }[]; children?: ReactNode }) {
  return (
    <article className="proc-print">
      <header>
        <div>
          <p className="proc-print-company">Ambitions Metal Products LLC</p>
          <p>Dubai Investment Park, Dubai, UAE</p>
        </div>
        <div className="text-end">
          <h1>{title}</h1>
          {code && <p>{code}</p>}
        </div>
      </header>
      <dl>{meta.map((m) => <div key={m.label}><dt>{m.label}</dt><dd>{m.value}</dd></div>)}</dl>
      {children}
      <footer>{t("print.footer", { date: formatDate(new Date().toISOString()) })}</footer>
    </article>
  );
}
