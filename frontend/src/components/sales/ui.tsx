import { useState, type ReactNode } from "react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, CircleDot, Info, type LucideIcon } from "lucide-react";
import { Tip } from "../ui/tooltip";
import { Modal } from "../ui/dialog";
import { Button } from "../ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { CardSkeleton, DataState } from "../ui/async-state";
import { cn } from "../../lib/utils";
import { roles, setRole, useSession, type Role } from "../../lib/permissions";
import { dateTime, money, quantity } from "../../lib/formatters";
import {
  amountInWords,
  lineTotals,
  marginPct,
  sectionSubtotals,
  toMinor,
  type DocumentTotals,
} from "../../lib/salesMath";
import type { Currency, QuotationActivity, QuotationLine } from "../../types/quotation";
import "./sales.css";

// Building blocks shared by the CRM & Sales document modules.

export type BadgeTone = "outline" | "amber" | "blue" | "purple" | "green" | "red" | "muted";
const toneClass: Record<BadgeTone, string> = {
  outline: "border border-border bg-transparent text-muted-foreground",
  amber: "status-qc",
  blue: "status-production",
  purple: "bg-primary/10 text-primary",
  green: "status-dispatched",
  red: "status-delayed",
  muted: "bg-muted text-muted-foreground",
};
export function StatusBadge({ label, tone }: { label: string; tone: BadgeTone }) {
  return (
    <span className={cn("status-badge", toneClass[tone])}>
      <i />
      {label}
    </span>
  );
}

/** Truncates long text and shows the full value in a tooltip. */
export function Truncate({ text, className }: { text: string; className?: string }) {
  if (!text) return <span className="text-muted-foreground">—</span>;
  return (
    <Tip label={text}>
      <span tabIndex={0} className={cn("block truncate", className)}>
        {text}
      </span>
    </Tip>
  );
}

export function Banner({
  tone = "info",
  title,
  children,
  action,
}: {
  tone?: "info" | "warning";
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const Icon = tone === "warning" ? AlertTriangle : Info;
  return (
    <div
      className={cn("q-banner", tone === "warning" ? "q-banner-warning" : "q-banner-info")}
      role={tone === "warning" ? "alert" : "status"}
    >
      <Icon size={17} className={tone === "warning" ? "text-accent" : "text-muted-foreground"} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        {children && <div className="mt-1 text-xs text-muted-foreground">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("q-field", className)}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && !error && <p className="q-hint">{hint}</p>}
      {error && (
        <p id={`${htmlFor}-error`} className="q-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="q-progress" role="progressbar" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export type KpiTone = "blue" | "green" | "amber" | "red" | "violet" | "slate";

function Spark({ points }: { points: number[] }) {
  const max = Math.max(1, ...points), w = 84, h = 30, pad = 3;
  const xy = points.map((v, i) => [pad + (i / (points.length - 1)) * (w - pad * 2), h - pad - (v / max) * (h - pad * 2)]);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const [ex, ey] = xy[xy.length - 1];
  return (
    <svg className="q-kpi-spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
      <path d={`${line} L${ex.toFixed(1)} ${h} L${pad} ${h} Z`} fill="currentColor" opacity="0.1" />
      <path d={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={ex} cy={ey} r="3" fill="currentColor" stroke="hsl(var(--card))" strokeWidth="2" />
    </svg>
  );
}

function Delta({ value, upIsGood = true }: { value: number | null; upIsGood?: boolean }) {
  if (value === null) return <span className="q-kpi-delta is-flat">—</span>;
  const flat = value === 0, good = flat ? null : value > 0 === upIsGood;
  const Icon = value < 0 ? ArrowDownRight : ArrowUpRight;
  return (
    <span className={cn("q-kpi-delta", flat ? "is-flat" : good ? "is-good" : "is-bad")}>
      {!flat && <Icon size={12} aria-hidden="true" />}
      <span className="sr-only">{value > 0 ? "Up" : value < 0 ? "Down" : "No change,"}</span>
      {flat ? "0%" : `${Math.abs(value)}%`}
    </span>
  );
}

export interface KpiCard {
  label: string;
  value: string;
  caption: string;
  warning?: boolean;
  /** Icon shown in a tinted chip. Cards without one keep the plain layout. */
  icon?: LucideIcon;
  tone?: KpiTone;
  /** Percent change vs a previous period; null shows "—". Omit for no badge. */
  delta?: number | null;
  /** Set false when a rise is bad (e.g. overdue items). */
  upIsGood?: boolean;
  /** Small trend line under the value (needs 2+ points). */
  spark?: number[];
  /** Makes the card a filter button. */
  onClick?: () => void;
  active?: boolean;
}
export function KpiCards<T>({
  query,
  render,
}: {
  query: { isPending: boolean; isError: boolean; data: T | undefined; refetch: () => unknown };
  render: (data: T) => KpiCard[];
}) {
  if (query.isPending)
    return (
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[1, 2, 3, 4].map((key) => (
          <CardSkeleton key={key} className="!min-h-[118px]" />
        ))}
      </div>
    );
  if (query.isError || query.data === undefined)
    return (
      <div className="dashboard-card">
        <DataState error onRetry={() => query.refetch()} />
      </div>
    );
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {render(query.data).map((card) => {
        const Icon = card.icon;
        const tone = card.tone ?? (card.warning ? "amber" : "blue");
        const showSpark = !!card.spark && card.spark.length > 1;
        const body = (
          <>
            {(Icon || card.delta !== undefined) && (
              <div className="q-kpi-top">
                {Icon ? <span className={cn("q-kpi-chip", `tone-${tone}`)}><Icon size={16} aria-hidden="true" /></span> : <span />}
                {card.delta !== undefined && <Delta value={card.delta} upIsGood={card.upIsGood} />}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="q-kpi-label">{card.label}</h3>
              <div className="mt-1.5 flex min-h-[30px] items-end justify-between gap-2">
                <p className="q-kpi-value" title={card.value}>{card.value}</p>
                {showSpark && <span className={cn("q-kpi-sparkwrap", `tone-${tone}`)}><Spark points={card.spark!} /></span>}
              </div>
            </div>
            <p className={cn("q-kpi-caption", card.warning && "is-warning")}>{card.caption}</p>
          </>
        );
        return card.onClick ? (
          <button
            key={card.label}
            type="button"
            aria-pressed={!!card.active}
            onClick={card.onClick}
            className={cn(
              "dashboard-card q-kpi is-clickable w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
              card.active && "ring-2 ring-primary",
            )}
          >
            {body}
          </button>
        ) : (
          <section key={card.label} className="dashboard-card q-kpi">{body}</section>
        );
      })}
    </div>
  );
}

export function Pagination({
  page,
  pageSize,
  count,
  noun,
  onPage,
}: {
  page: number;
  pageSize: number;
  count: number;
  noun: string;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  return (
    <div className="orders-footer !flex flex-wrap items-center justify-between">
      <span>
        Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, count)} of {count} {noun}
      </span>
      <nav className="flex items-center gap-2" aria-label="Pagination">
        <Button variant="outline" size="icon" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft size={15} />
        </Button>
        <span className="min-w-16 text-center tabular-nums" aria-live="polite">
          Page {page} of {pages}
        </span>
        <Button variant="outline" size="icon" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight size={15} />
        </Button>
      </nav>
    </div>
  );
}

export function ActivityList({ entries, children }: { entries: QuotationActivity[]; children?: ReactNode }) {
  return (
    <section className="dashboard-card" aria-label="Activity">
      {children}
      <ol className="q-timeline">
        {[...entries].reverse().map((entry) => (
          <li key={entry.id}>
            <span className="list-icon !h-10 !w-10 shrink-0"><CircleDot size={15} /></span>
            <div className="min-w-0 pt-1">
              <p className="text-sm font-medium">{entry.action}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{entry.userName} · {dateTime(entry.at)}</p>
              {entry.note && <p className="mt-2 whitespace-pre-line rounded-xl bg-muted/60 px-3 py-2 text-xs">{entry.note}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Subtotal → grand total with the amount in words. */
export function TotalsList({
  totals,
  currency,
  error,
}: {
  totals: DocumentTotals;
  currency: Currency;
  error?: string;
}) {
  return (
    <>
      <dl className="totals-list">
        <div><dt>Subtotal</dt><dd>{money(totals.gross, currency)}</dd></div>
        <div><dt>Discount</dt><dd>{totals.discount ? `− ${money(totals.discount, currency)}` : money(0, currency)}</dd></div>
        <div><dt>Net</dt><dd>{money(totals.net, currency)}</dd></div>
        <div><dt>VAT</dt><dd>{money(totals.vat, currency)}</dd></div>
      </dl>
      <div className="mt-3 border-t border-border pt-3">
        <p className="text-xs text-muted-foreground">Grand total</p>
        <p className="q-amount mt-1 text-2xl font-semibold tracking-tight">{money(totals.total, currency)}</p>
        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{amountInWords(totals.total, currency)}</p>
        {error && <p className="q-error mt-2" role="alert">{error}</p>}
      </div>
    </>
  );
}

/** Internal cost and margin per line. Editable when onCostChange is given. */
export function CostMarginPanel({
  lines,
  totals,
  currency,
  minMarginPct,
  onCostChange,
}: {
  lines: QuotationLine[];
  totals: DocumentTotals;
  currency: Currency;
  minMarginPct: number;
  onCostChange?: (lineId: string, cost: number) => void;
}) {
  return (
    <section className="dashboard-card" aria-labelledby="cost-title">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id="cost-title" className="text-sm font-semibold">Internal · cost & margin</h2>
        <span className="text-[11px] text-muted-foreground">Not shown to the customer</span>
      </div>
      <ul className="divide-y divide-border">
        {lines.map((line, index) => {
          const t = lineTotals(line);
          const margin = marginPct(t.net, t.cost);
          return (
            <li key={line.id} className="grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_120px_110px_80px] sm:items-center">
              <span className="truncate text-sm">{index + 1}. {line.description || "No item yet"}</span>
              <div className="q-field">
                <label htmlFor={`cost-${line.id}`} className="sm:sr-only">Unit cost</label>
                <input
                  id={`cost-${line.id}`}
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  className="q-input q-num"
                  aria-label={`Unit cost for line ${index + 1}`}
                  disabled={!onCostChange}
                  value={Number.isFinite(line.unitCost) ? line.unitCost : ""}
                  onChange={(event) => onCostChange?.(line.id, event.target.value === "" ? Number.NaN : Number(event.target.value))}
                />
              </div>
              <span className="q-amount text-right text-xs text-muted-foreground">Cost {money(t.cost, currency)}</span>
              <span className={cn("text-right text-sm font-medium tabular-nums", margin !== null && margin < minMarginPct && "text-accent")}>
                {margin === null ? "—" : `${margin.toFixed(1)}%`}
              </span>
            </li>
          );
        })}
      </ul>
      <dl className="totals-list mt-3 border-t border-border pt-3">
        <div><dt>Total cost</dt><dd>{money(totals.cost, currency)}</dd></div>
        <div><dt>Margin</dt><dd>{money(totals.margin, currency)}</dd></div>
        <div>
          <dt>Overall margin</dt>
          <dd className={cn(totals.marginPct !== null && totals.marginPct < minMarginPct && "text-accent")}>
            {totals.marginPct === null ? "—" : `${totals.marginPct.toFixed(1)}%`}
          </dd>
        </div>
      </dl>
    </section>
  );
}

/** Dev-only role switcher for testing permissions. */
export function RoleSwitcher() {
  const { user } = useSession();
  if (!import.meta.env.DEV || import.meta.env.VITE_USE_MOCK_AUTH !== "true") return null;
  return (
    <div className="q-no-print flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground">
      <label htmlFor="dev-role" className="font-medium">
        Dev role
      </label>
      <select
        id="dev-role"
        className="q-input !h-9 !w-auto"
        value={user.role}
        onChange={(event) => setRole(event.target.value as Role)}
      >
        {(Object.keys(roles) as Role[]).map((role) => (
          <option key={role} value={role}>
            {roles[role].label}
          </option>
        ))}
      </select>
      <span>Signed in as {user.name}</span>
    </div>
  );
}

/** Dev-only floating "DEV" pill with the role switcher, out of the page layout. */
export function DevRolePill() {
  const { user } = useSession();
  const [open, setOpen] = useState(false);
  if (!import.meta.env.DEV || import.meta.env.VITE_USE_MOCK_AUTH !== "true") return null;
  return (
    <div className="dev-pill q-no-print">
      {open && (
        <div className="mb-2 w-64 rounded-2xl border border-border bg-card p-3 text-xs shadow-xl" role="dialog" aria-label="Developer tools">
          <label htmlFor="dev-role-pill" className="font-medium text-muted-foreground">Test as role</label>
          <Select value={user.role} onValueChange={(value) => setRole(value as Role)}>
            <SelectTrigger id="dev-role-pill" className="mt-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              {(Object.keys(roles) as Role[]).map((role) => (
                <SelectItem key={role} value={role}>{roles[role].label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="mt-2 text-muted-foreground">Signed in as {user.name}</p>
        </div>
      )}
      <button
        type="button"
        className="ml-auto flex min-h-11 items-center gap-2 rounded-full bg-foreground px-4 text-xs font-semibold text-background shadow-lg"
        aria-expanded={open}
        aria-label={`Developer tools, role ${(roles[user.role as Role]?.label ?? user.role)}`}
        onClick={() => setOpen((value) => !value)}
      >
        DEV · {(roles[user.role as Role]?.label ?? user.role)}
      </button>
    </div>
  );
}

/** Read-only line items: table on tablet/desktop, cards on mobile. */
export function LinesReadOnly({
  lines,
  currency,
  useSections,
}: {
  lines: QuotationLine[];
  currency: Currency;
  useSections: boolean;
}) {
  const groups = useSections ? sectionSubtotals(lines) : [{ section: "", lines, net: 0 }];
  let row = 0;
  return (
    <>
      <div className="desktop-table">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Item</th>
              <th className="hidden lg:table-cell">UOM</th>
              <th className="text-right">Qty</th>
              <th className="text-right">Unit price</th>
              <th className="text-right">Disc.</th>
              <th className="hidden text-right lg:table-cell">VAT</th>
              <th className="text-right">Line total</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => [
              group.section && (
                <tr key={`h-${group.section}`}>
                  <td colSpan={8} className="!h-10 bg-muted/40 font-semibold">
                    {group.section}
                  </td>
                </tr>
              ),
              ...group.lines.map((line) => {
                row += 1;
                const totals = lineTotals(line);
                return (
                  <tr key={line.id}>
                    <td className="text-muted-foreground">{row}</td>
                    <td className="max-w-[360px] whitespace-normal py-3">
                      <p className="font-medium">{line.description}</p>
                      {line.specification && (
                        <p className="mt-0.5 text-[11px] text-muted-foreground">{line.specification}</p>
                      )}
                    </td>
                    <td className="hidden lg:table-cell">{line.uom}</td>
                    <td className="text-right tabular-nums">
                      {quantity(line.qty)} <span className="lg:hidden">{line.uom}</span>
                    </td>
                    <td className="text-right tabular-nums">{money(toMinor(line.unitPrice), currency)}</td>
                    <td className="text-right tabular-nums">{line.discountPct ? `${line.discountPct}%` : "—"}</td>
                    <td className="hidden text-right tabular-nums lg:table-cell">{line.vatPct}%</td>
                    <td className="text-right font-medium tabular-nums">{money(totals.net, currency)}</td>
                  </tr>
                );
              }),
              group.section && (
                <tr key={`s-${group.section}`}>
                  <td colSpan={7} className="!h-10 text-right text-muted-foreground">
                    {group.section} subtotal
                  </td>
                  <td className="!h-10 text-right font-semibold tabular-nums">{money(group.net, currency)}</td>
                </tr>
              ),
            ])}
          </tbody>
        </table>
      </div>
      <div className="mobile-orders">
        {lines.map((line, index) => {
          const totals = lineTotals(line);
          return (
            <div className="mobile-order" key={line.id}>
              <div className="flex justify-between gap-3 text-sm">
                <span className="min-w-0 font-medium">
                  {index + 1}. {line.description}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{money(totals.net, currency)}</span>
              </div>
              {line.section && useSections && (
                <p className="mt-1 text-[11px] font-medium text-muted-foreground">{line.section}</p>
              )}
              {line.specification && <p className="mt-1 text-xs text-muted-foreground">{line.specification}</p>}
              <p className="mt-2 text-xs text-muted-foreground">
                {quantity(line.qty)} {line.uom} × {money(toMinor(line.unitPrice), currency)}
                {line.discountPct ? ` · ${line.discountPct}% off` : ""} · VAT {line.vatPct}%
              </p>
            </div>
          );
        })}
      </div>
    </>
  );
}

export function NoteDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  pending,
  onConfirm,
  label = "Reason",
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  pending: boolean;
  onConfirm: (note: string) => void;
  label?: string;
  children?: ReactNode;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={title} description={description}>
      {children}
      <div className="q-field">
        <label htmlFor="action-note">{label}</label>
        <textarea id="action-note" className="q-input" rows={3} value={note} aria-invalid={!!error || undefined} onChange={(event) => setNote(event.target.value)} />
        {error && <p className="q-error" role="alert">{error}</p>}
      </div>
      <Button
        className="mt-6 h-11 w-full"
        disabled={pending}
        onClick={() => {
          if (!note.trim()) return setError(`Add a ${label.toLowerCase()}.`);
          onConfirm(note.trim());
        }}
      >
        {pending ? "Saving…" : confirmLabel}
      </Button>
    </Modal>
  );
}
