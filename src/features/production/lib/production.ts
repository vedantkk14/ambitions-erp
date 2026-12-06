/**
 * Pure production calculations and Asia/Dubai time helpers. No React, no I/O.
 * Dubai is UTC+4 with no daylight saving, so a fixed offset is exact.
 */
import type { LossRow, Metrics, ProdFilters, RangeKey, Risk, ShiftId } from "../types";

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
const OFFSET = 4 * HOUR;
/** Business day starts with the day shift. */
export const DAY_START_HOUR = 7;
export const NIGHT_START_HOUR = 19;

/* ---------- Time (Asia/Dubai) ---------- */
export function dubaiParts(ms: number) {
  const d = new Date(ms + OFFSET);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes(), dow: d.getUTCDay() };
}
/** Epoch ms for a Dubai wall-clock time. */
export const dubaiMs = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m, d, h, min) - OFFSET;
const pad = (n: number) => String(n).padStart(2, "0");
export const isoDate = (y: number, m: number, d: number) => {
  const x = new Date(Date.UTC(y, m, d));
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
};
export function parseDate(s: string) {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m: m - 1, d };
}
export const addDaysIso = (s: string, n: number) => { const p = parseDate(s); return isoDate(p.y, p.m, p.d + n); };

/** Business day (yyyy-MM-dd) a moment belongs to: a shift crossing midnight counts toward its start date. */
export function businessDay(ms: number): string {
  const p = dubaiParts(ms - DAY_START_HOUR * HOUR);
  return isoDate(p.y, p.m, p.d);
}
/** Start of a business day (07:00 Dubai). */
export function dayStart(day: string): number {
  const p = parseDate(day);
  return dubaiMs(p.y, p.m, p.d, DAY_START_HOUR);
}
export function shiftOf(ms: number): ShiftId {
  const h = dubaiParts(ms).h;
  return h >= DAY_START_HOUR && h < NIGHT_START_HOUR ? "day" : "night";
}
export function shiftStart(day: string, shift: ShiftId) {
  return dayStart(day) + (shift === "night" ? 12 * HOUR : 0);
}
/** Plant is closed on Fridays (business-day based). */
export function isClosedDay(day: string) {
  const p = parseDate(day);
  return new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay() === 5;
}

export interface ResolvedRange {
  from: number;
  /** Exclusive end of the selection (may be in the future for today's plan). */
  end: number;
  /** Elapsed end: min(end, now). */
  to: number;
  prevFrom: number;
  prevTo: number;
  granularity: "hour" | "day";
  days: string[];
}

/** Turns URL filters into concrete time windows (+ the previous comparable period). */
export function resolveRange(f: Pick<ProdFilters, "range" | "from" | "to">, now: number): ResolvedRange {
  const today = businessDay(now);
  const span = (fromDay: string, toDay: string) => {
    const days: string[] = [];
    for (let d = fromDay; d <= toDay && days.length < 400; d = addDaysIso(d, 1)) days.push(d);
    return days;
  };
  const build = (fromDay: string, toDay: string, prevShiftDays: number | "len") => {
    const from = dayStart(fromDay);
    const end = dayStart(toDay) + DAY;
    const to = Math.min(end, now);
    const len = Math.max(to - from, 0);
    const prevFrom = prevShiftDays === "len" ? from - (end - from) : from - prevShiftDays * DAY;
    const days = span(fromDay, toDay);
    return { from, end, to, prevFrom, prevTo: prevFrom + len, granularity: days.length > 1 ? "day" as const : "hour" as const, days };
  };
  switch (f.range) {
    case "yesterday": { const y = addDaysIso(today, -1); return build(y, y, 1); }
    case "week": {
      // Work week starts Saturday (plant closed Fridays).
      const p = parseDate(today);
      const dow = new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay();
      const sat = addDaysIso(today, -((dow + 1) % 7));
      return build(sat, today, 7);
    }
    case "month": {
      const p = parseDate(today);
      const first = isoDate(p.y, p.m, 1);
      const r = build(first, today, 0);
      const prevFirst = isoDate(p.y, p.m - 1, 1);
      const prevFrom = dayStart(prevFirst);
      return { ...r, prevFrom, prevTo: Math.min(prevFrom + (r.to - r.from), r.from) };
    }
    case "custom": {
      let a = f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from) ? f.from : today;
      let b = f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to) ? f.to : a;
      if (a > b) [a, b] = [b, a];
      if (b > today) b = today;
      if (a > b) a = b;
      return build(a, b, "len");
    }
    default:
      return build(today, today, 1);
  }
}

export const RANGE_KEYS: RangeKey[] = ["today", "yesterday", "week", "month", "custom"];

/* ---------- KPI maths (every division guarded) ---------- */
export const safeDiv = (a: number, b: number): number | null => (b > 0 && Number.isFinite(a) ? a / b : null);

/** OEE = Availability × Performance × Quality. Performance is capped at 100% for OEE. */
export function oee(m: Pick<Metrics, "plannedMin" | "runMin" | "idealKg" | "producedKg" | "rejectKg">) {
  const availability = safeDiv(m.runMin, m.plannedMin);
  const performance = safeDiv(m.producedKg, m.idealKg);
  const quality = safeDiv(m.producedKg - m.rejectKg, m.producedKg);
  const value = availability === null || performance === null || quality === null ? null : availability * Math.min(performance, 1) * quality;
  return { availability, performance, quality, value };
}
/** Good output ÷ plan. Not capped: overruns show above 100%. */
export const attainment = (producedKg: number, plannedKg: number) => safeDiv(producedKg, plannedKg);
export const onTimePct = (onTime: number, completed: number) => safeDiv(onTime, completed);
export const scrapPct = (rejectKg: number, producedKg: number) => safeDiv(rejectKg, producedKg);
export const goodKg = (m: Pick<Metrics, "producedKg" | "rejectKg">) => m.producedKg - m.rejectKg;

export function emptyMetrics(): Metrics {
  return { plannedKg: 0, producedKg: 0, rejectKg: 0, plannedMin: 0, runMin: 0, idealKg: 0, woCompleted: 0, woOnTime: 0 };
}
export function addMetrics(a: Metrics, b: Partial<Metrics>): Metrics {
  for (const k of Object.keys(b) as (keyof Metrics)[]) a[k] += b[k] ?? 0;
  return a;
}

/** Work-order progress (not capped) — planned 0 → null. */
export const progress = (produced: number, planned: number) => safeDiv(produced, planned);

/**
 * Risk from remaining qty ÷ current rate vs the due time.
 * `availableHours` = scheduled machine hours left before due (closed days/off-shifts excluded).
 */
export function riskOf(i: { remainingKg: number; rateKgPerHour: number; availableHours: number; now: number; due: number }): Risk {
  if (i.remainingKg <= 0) return "on_track";
  if (i.now > i.due) return "late";
  if (i.rateKgPerHour <= 0) return "at_risk";
  return i.remainingKg / i.rateKgPerHour > i.availableHours ? "at_risk" : "on_track";
}

/** Pareto: sorted desc, top N + "Other", with share and cumulative share of the total. */
export function pareto<R extends string>(rows: { reason: R; value: number }[], top = 5): LossRow<R>[] {
  const sorted = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const head: { reason: R | "other"; value: number }[] = sorted.slice(0, top);
  const rest = sorted.slice(top).reduce((s, r) => s + r.value, 0);
  if (rest > 0) head.push({ reason: "other", value: rest });
  const total = head.reduce((s, r) => s + r.value, 0);
  let cum = 0;
  return head.map((r) => {
    cum += r.value;
    return { ...r, pct: total ? r.value / total : 0, cumPct: total ? cum / total : 0 };
  });
}

/** Change vs previous period. Percentages compare in percentage points. */
export function delta(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null) return null;
  return cur - prev;
}

/* ---------- Formatting ---------- */
const nf0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
export const fmtNum = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined || !Number.isFinite(n) ? "—" : (digits ? new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }) : nf0).format(n);
export const fmtPct = (x: number | null | undefined, digits = 1) =>
  x === null || x === undefined || !Number.isFinite(x) ? "—" : `${(x * 100).toFixed(digits)}%`;
/** kg below 100 t, tonnes above (KPI values). */
export function fmtKg(kg: number | null | undefined) {
  if (kg === null || kg === undefined || !Number.isFinite(kg)) return "—";
  return Math.abs(kg) >= 100_000 ? `${nf1.format(kg / 1000)} t` : `${nf0.format(kg)} kg`;
}
export const fmtQty = (q: number | null | undefined, unit: string) => (q === null || q === undefined ? "—" : `${unit === "kg" ? nf0.format(q) : nf0.format(Math.round(q))} ${unit}`);
export function fmtDuration(min: number) {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${m % 60 ? `${m % 60} min` : ""}`.trim();
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}
const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", hour: "2-digit", minute: "2-digit", hour12: false });
const dayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", day: "2-digit", month: "short" });
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const weekdayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", weekday: "short", day: "2-digit", month: "short" });
export const fmtTime = (iso: string | number) => timeFmt.format(new Date(iso));
export const fmtDay = (iso: string | number) => dayFmt.format(new Date(iso));
export const fmtDateTime = (iso: string | number) => dateTimeFmt.format(new Date(iso));
export const fmtWeekday = (iso: string | number) => weekdayFmt.format(new Date(iso));
/** Due date with time (work orders are scheduled to the hour). */
export const fmtDue = (iso: string) => `${fmtDay(iso)}, ${fmtTime(iso)}`;
