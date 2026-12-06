import type { Currency } from "./calc";

const TZ = "Asia/Dubai";

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: TZ });
const qtyFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const moneyFmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compactFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** dd MMM yyyy in Asia/Dubai. Accepts ISO date or datetime. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00+04:00` : iso);
  return Number.isNaN(d.getTime()) ? "—" : dateFmt.format(d);
}

export function formatQty(qty: number | null | undefined, uom?: string): string {
  if (qty == null) return "—";
  return uom ? `${qtyFmt.format(qty)} ${uom}` : qtyFmt.format(qty);
}

export function formatMoney(minor: number | null | undefined, currency: Currency = "AED"): string {
  if (minor == null) return "—";
  return `${currency} ${moneyFmt.format(minor / 100)}`;
}

export function formatCompactMoney(minor: number, currency: Currency = "AED"): string {
  return `${currency} ${compactFmt.format(minor / 100)}`;
}

/** Today's date (yyyy-mm-dd) in Dubai. */
export function todayDubai(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(now);
}

/** Whole days from today (Dubai) until an ISO date; negative if past. */
export function daysUntil(isoDate: string, now = new Date()): number {
  const a = Date.parse(`${todayDubai(now)}T00:00:00Z`);
  const b = Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
