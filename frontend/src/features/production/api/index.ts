/**
 * Mock production API. Every function mirrors a planned DRF endpoint under /api/production/;
 * swap the bodies for authenticated fetches when the backend lands (keep the response shapes).
 * All aggregates come from one simulated timeline, so KPIs, charts, board, list and the header
 * "On the floor" pill always agree.
 */
import { ApiError, respond } from "../../procurement/api/http";
import { serverCan } from "../../procurement/api";
import type { Paginated } from "../../procurement/types";
import {
  addMetrics, attainment, businessDay, DAY, dayStart, emptyMetrics, goodKg, HOUR, isClosedDay, MIN, pareto,
  resolveRange, riskOf, shiftOf, shiftStart, addDaysIso, type ResolvedRange,
} from "../lib/production";
import { MACHINES, PLAN_EFFICIENCY, plant, PRICE_FILS, SCRAP_COST_FILS_PER_KG, SIGNAL_LAG_MIN, woDef, type MachineSim, type Segment, type WoDef } from "./seed";
import {
  FAMILY_UNIT, type AttentionItem, type AttentionResponse, type ClosedReason, type FloorStatus, type KpiResponse, type LossesResponse,
  type MachineDetail, type MachineSnapshot, type Metrics, type ProdFilters, type ScrapReason, type SeriesBucket, type SeriesResponse,
  type StopEvent, type StopReason, type TimelineBand, type WorkOrder, type WorkOrderDetail, type WoStatus,
} from "../types";

/* ---------- Dev flags (demo bar) ---------- */
const flag = (key: string) => ({
  get: () => { try { return localStorage.getItem(key) === "1"; } catch { return false; } },
  set: (on: boolean) => { try { if (on) localStorage.setItem(key, "1"); else localStorage.removeItem(key); } catch { /* storage disabled */ } },
});
export const prodDevFlags = {
  /** Losses endpoint returns 500 — shows one widget failing on its own. */
  failWidget: flag("prod-dev-fail"),
  /** Responses carry an `asOf` 6 minutes old. */
  stale: flag("prod-dev-stale"),
  /** Moves the clock to last Friday (plant closed). */
  friday: flag("prod-dev-friday"),
};

/** Server clock. Demo-only: the "Friday" flag rewinds to the latest Friday 10:30. */
export function nowMs(): number {
  const real = Date.now();
  if (!prodDevFlags.friday.get()) return real;
  let day = businessDay(real);
  for (let i = 0; i < 7 && !isClosedDay(day); i++) day = addDaysIso(day, -1);
  return Math.min(dayStart(day) + 3.5 * HOUR, real);
}
const asOf = (now: number) => new Date(now - (prodDevFlags.stale.get() ? 6 * MIN : 0)).toISOString();
const iso = (ms: number) => new Date(ms).toISOString();
function requireMachines() {
  if (!serverCan("production.machines")) throw new ApiError(403, "errors.forbidden");
}
const canCost = () => serverCan("production.cost");

/* ---------- Integration over timelines ---------- */
interface Acc extends Metrics {
  stops: Partial<Record<StopReason, number>>;
  scrap: Partial<Record<ScrapReason, number>>;
}
const emptyAcc = (): Acc => ({ ...emptyMetrics(), stops: {}, scrap: {} });

function firstIndex(segs: Segment[], t: number) {
  let lo = 0, hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid].to <= t) lo = mid + 1; else hi = mid;
  }
  return lo;
}
/** Adds machine activity in [from, to) to `acc`. Plan comes from scheduled time only. */
function integrate(sim: MachineSim, from: number, to: number, acc: Acc) {
  if (to <= from) return acc;
  const segs = sim.segments;
  const rate = sim.def.idealKgPerHour;
  for (let i = firstIndex(segs, from); i < segs.length && segs[i].from < to; i++) {
    const s = segs[i];
    const ms = Math.min(s.to, to) - Math.max(s.from, from);
    if (ms <= 0 || !s.scheduled) continue;
    const min = ms / MIN;
    acc.plannedMin += min;
    acc.plannedKg += (ms / HOUR) * rate * PLAN_EFFICIENCY;
    if (s.state === "running") {
      const kg = (ms / HOUR) * rate * s.perf;
      acc.runMin += min;
      acc.idealKg += (ms / HOUR) * rate;
      acc.producedKg += kg;
      acc.rejectKg += kg * s.rejectRate;
      if (s.scrap) acc.scrap[s.scrap] = (acc.scrap[s.scrap] ?? 0) + kg * s.rejectRate;
    } else if (s.reason) acc.stops[s.reason] = (acc.stops[s.reason] ?? 0) + min;
  }
  return acc;
}
/** Planned kg for scheduled time in [from, to), regardless of now (future plan line). */
function planKg(sim: MachineSim, from: number, to: number) {
  let ms = 0;
  for (const w of sim.windows) if (w.to > from && w.from < to) ms += Math.min(w.to, to) - Math.max(w.from, from);
  return (ms / HOUR) * sim.def.idealKgPerHour * PLAN_EFFICIENCY;
}
function scheduledMinutes(sim: MachineSim, from: number, to: number) {
  let ms = 0;
  for (const w of sim.windows) if (w.to > from && w.from < to) ms += Math.min(w.to, to) - Math.max(w.from, from);
  return ms / MIN;
}
/** Calendar time after `minutes` of scheduled machine time (extrapolates past the horizon). */
function addScheduled(sim: MachineSim, from: number, minutes: number) {
  let left = minutes * MIN;
  for (const w of sim.windows) {
    if (w.to <= from) continue;
    const start = Math.max(w.from, from);
    const avail = w.to - start;
    if (left <= avail) return start + left;
    left -= avail;
  }
  const last = sim.windows[sim.windows.length - 1]?.to ?? from;
  return Math.max(last, from) + left * 2;
}

/* ---------- Shift-filtered range integration ---------- */
const matchesShift = (hourStart: number, shift: ProdFilters["shift"]) => shift === "all" || shiftOf(hourStart) === shift;
/** Integrates [from,to) for the machines, keeping only hours in the selected shift. */
function integrateRange(sims: MachineSim[], from: number, to: number, shift: ProdFilters["shift"], acc = emptyAcc()) {
  if (shift === "all") { for (const s of sims) integrate(s, from, to, acc); return acc; }
  // Shift windows are 12 h aligned to 07:00/19:00 — walk them instead of hours.
  for (let day = businessDay(from), guard = 0; dayStart(day) < to && guard < 400; day = addDaysIso(day, 1), guard++) {
    const a = Math.max(shiftStart(day, shift), from);
    const b = Math.min(shiftStart(day, shift) + 12 * HOUR, to);
    if (b > a) for (const s of sims) integrate(s, a, b, acc);
  }
  return acc;
}

/* ---------- Work orders (derived from the timeline) ---------- */
interface WoRun { def: WoDef; start: number; end: number | null; goodKg: number; rejectKg: number; held: boolean }

const MACHINE_ORDER = new Map(MACHINES.map((m, i) => [m.id, i]));
const woNo = (machineId: string, index: number) => `WO-26-${String(1000 + index * 11 + (MACHINE_ORDER.get(machineId) ?? 0)).padStart(4, "0")}`;

/** Attributes good output to consecutive work orders on each machine, up to `now`. */
function runsFor(sim: MachineSim, now: number): { runs: WoRun[]; nextIndex: number } {
  const runs: WoRun[] = [];
  let index = 0;
  let cur: WoRun = { def: woDef(sim.def, 0), start: sim.segments[0].from, end: null, goodKg: 0, rejectKg: 0, held: false };
  const target = (r: WoRun) => r.def.plannedKg * (r.def.holdAt ?? r.def.overrun);
  for (const s of sim.segments) {
    if (s.from >= now) break;
    if (s.state !== "running") continue;
    let t = s.from;
    const until = Math.min(s.to, now);
    const goodPerMs = (sim.def.idealKgPerHour * s.perf * (1 - s.rejectRate)) / HOUR;
    while (t < until) {
      const need = target(cur) - cur.goodKg;
      const finishAt = t + need / goodPerMs;
      if (finishAt <= until) {
        cur.goodKg += need;
        cur.rejectKg += need * (s.rejectRate / (1 - s.rejectRate));
        cur.end = finishAt;
        cur.held = cur.def.holdAt !== null;
        runs.push(cur);
        index++;
        cur = { def: woDef(sim.def, index), start: finishAt, end: null, goodKg: 0, rejectKg: 0, held: false };
        t = finishAt;
      } else {
        const kg = (until - t) * goodPerMs;
        cur.goodKg += kg;
        cur.rejectKg += kg * (s.rejectRate / (1 - s.rejectRate));
        t = until;
      }
    }
  }
  runs.push(cur);
  return { runs, nextIndex: index + 1 };
}

interface WoInternal extends WorkOrder { sim: MachineSim; index: number; endedMs: number | null }

let woCache: { at: number; cost: boolean; list: WoInternal[] } | null = null;

function allWorkOrders(now: number): WoInternal[] {
  const minute = Math.floor(now / MIN);
  const cost = canCost();
  if (woCache && woCache.at === minute && woCache.cost === cost) return woCache.list;
  const { sims } = plant(Date.now());
  const out: WoInternal[] = [];
  for (const sim of sims.values()) {
    const { runs, nextIndex } = runsFor(sim, now);
    const estMinutes = (d: WoDef) => (d.plannedKg / (sim.def.idealKgPerHour * PLAN_EFFICIENCY)) * 60;
    const make = (d: WoDef, index: number, start: number, status: WoStatus, r?: WoRun): WoInternal => {
      const due = addScheduled(sim, start, estMinutes(d) * d.dueFactor);
      const produced = r?.goodKg ?? 0;
      const unit = FAMILY_UNIT[sim.def.family];
      const toQty = (kg: number) => (unit === "kg" ? Math.round(kg) : Math.floor(kg / sim.def.kgPerUnit));
      const wo: WoInternal = {
        id: d.key, no: woNo(sim.def.id, index), product: d.product, family: sim.def.family, customer: d.customer, soRef: d.soRef,
        lineId: sim.def.id, lineName: sim.def.name, unit, plannedQty: d.plannedUnits, producedQty: toQty(produced),
        plannedKg: d.plannedKg, producedKg: Math.round(produced), rejectKg: Math.round(r?.rejectKg ?? 0),
        start: iso(start), due: iso(due), completedAt: status === "completed" && r?.end ? iso(r.end) : null, status,
        materialReady: d.materialReady, risk: null, etaAt: null, rateKgPerHour: null,
        valueFils: cost ? d.plannedUnits * PRICE_FILS[sim.def.family] : null, sim, index, endedMs: r?.end ?? null,
      };
      if (status === "in_progress") {
        const recent = integrate(sim, now - 2 * HOUR, now, emptyAcc());
        const sinceStart = scheduledMinutes(sim, start, now);
        const rate = recent.plannedMin > 0 ? goodKg(recent) / (recent.plannedMin / 60) : sinceStart > 0 ? produced / (sinceStart / 60) : 0;
        const remaining = Math.max(d.plannedKg - produced, 0);
        wo.rateKgPerHour = Math.round(rate);
        wo.risk = riskOf({ remainingKg: remaining, rateKgPerHour: rate, availableHours: scheduledMinutes(sim, now, due) / 60, now, due });
        wo.etaAt = rate > 0 ? iso(addScheduled(sim, now, (remaining / rate) * 60)) : null;
      }
      return wo;
    };
    runs.forEach((r, i) => {
      // Older history is summarised by KPIs; the list only needs the recent past.
      if (r.end !== null && r.end < now - 70 * DAY) return;
      // Holds older than a week were resumed and finished elsewhere in the plan — count them as completed.
      const status: WoStatus = r.end === null ? "in_progress" : r.held && r.end > now - 7 * DAY ? "on_hold" : r.def.qcHold && r.end > now - 10 * HOUR ? "qc" : "completed";
      out.push(make(r.def, i, r.start, status, r));
    });
    // Queue: next order released, the one after planned.
    const cur = out[out.length - 1];
    let start = cur.etaAt ? new Date(cur.etaAt).getTime() : now + 4 * HOUR;
    for (let k = 0; k < 2; k++) {
      const d = woDef(sim.def, nextIndex + k);
      out.push(make(d, nextIndex + k, start, k === 0 ? "released" : "planned"));
      start = addScheduled(sim, start, estMinutes(d));
    }
  }
  woCache = { at: minute, cost, list: out };
  return out;
}
const publicWo = ({ sim: _s, index: _i, endedMs: _e, ...wo }: WoInternal): WorkOrder => wo;

/* ---------- Filters ---------- */
function filteredSims(f: Partial<ProdFilters>): MachineSim[] {
  const { sims } = plant(Date.now());
  return [...sims.values()].filter((s) => (!f.line || s.def.id === f.line) && (!f.family || s.def.family === f.family));
}
export function parseFilters(p: Record<string, string | undefined>): ProdFilters {
  return {
    range: (["today", "yesterday", "week", "month", "custom"].includes(p.range ?? "") ? p.range : "today") as ProdFilters["range"],
    from: p.from, to: p.to,
    shift: p.shift === "day" || p.shift === "night" ? p.shift : "all",
    line: p.line || undefined,
    family: (p.family || undefined) as ProdFilters["family"],
  };
}
function closedReason(r: ResolvedRange, plannedMin: number): ClosedReason {
  if (plannedMin > 0) return null;
  if (r.to <= plant(Date.now()).start) return "no_data";
  return r.days.length > 0 && r.days.every(isClosedDay) ? "friday" : "no_shift";
}

/** Buckets for charts/sparklines: hours of a single day (shift-filtered) or business days. */
function buckets(r: ResolvedRange, shift: ProdFilters["shift"]) {
  const out: { start: number; end: number; day: string }[] = [];
  if (r.granularity === "hour") {
    for (let t = r.from; t < r.end; t += HOUR) if (matchesShift(t, shift)) out.push({ start: t, end: t + HOUR, day: businessDay(t) });
  } else for (const day of r.days) out.push({ start: dayStart(day), end: dayStart(day) + DAY, day });
  return out;
}

function machineAt(sim: MachineSim, t: number) {
  const segs = sim.segments;
  const i = firstIndex(segs, t);
  return { seg: segs[i], i };
}
const isLateAt = (wo: WoInternal, t: number) => {
  const start = new Date(wo.start).getTime();
  const end = wo.status === "in_progress" ? Infinity : wo.endedMs;
  return end !== null && start <= t && t < end && new Date(wo.due).getTime() < t;
};

/* ---------- Endpoints ---------- */
export const productionApi = {
  /** GET /api/production/kpis/ */
  kpis: (f: ProdFilters) => respond<KpiResponse>(() => {
    const now = nowMs();
    const r = resolveRange(f, now);
    const sims = filteredSims(f);
    const ids = new Set(sims.map((s) => s.def.id));
    const wos = allWorkOrders(now).filter((w) => ids.has(w.lineId));
    const completions = (from: number, to: number) => {
      const m = { woCompleted: 0, woOnTime: 0 };
      for (const w of wos) {
        if (!w.completedAt) continue;
        const t = new Date(w.completedAt).getTime();
        if (t < from || t >= to || !matchesShift(t, f.shift)) continue;
        m.woCompleted++;
        if (t <= new Date(w.due).getTime()) m.woOnTime++;
      }
      return m;
    };
    const metrics = (from: number, to: number): Metrics => {
      const { stops: _s, scrap: _c, ...m } = integrateRange(sims, from, to, f.shift);
      return addMetrics(m, completions(from, to));
    };
    const current = metrics(r.from, r.to);
    const bs = buckets(r, f.shift).filter((b) => b.start < now);
    const running = sims.filter((s) => machineAt(s, now).seg?.state === "running").length;
    const inProgress = wos.filter((w) => w.status === "in_progress");
    return {
      asOf: asOf(now),
      closed: closedReason(r, current.plannedMin),
      current,
      previous: metrics(r.prevFrom, r.prevTo),
      series: bs.map((b) => metrics(b.start, Math.min(b.end, now))),
      machinesTotal: sims.length,
      machinesRunning: running,
      machinesRunningPrev: sims.filter((s) => machineAt(s, now - DAY).seg?.state === "running").length,
      runningSeries: bs.map((b) => { const a = integrateRange(sims, b.start, Math.min(b.end, now), "all"); return a.runMin / Math.max((Math.min(b.end, now) - b.start) / MIN, 1); }),
      behind: inProgress.filter((w) => w.risk !== "on_track").length,
      behindPrev: wos.filter((w) => isLateAt(w, now - DAY)).length,
      behindSeries: bs.map((b) => wos.filter((w) => isLateAt(w, Math.min(b.end, now) - 1)).length),
    };
  }),

  /** GET /api/production/output/ — production vs plan. */
  series: (f: ProdFilters) => respond<SeriesResponse>(() => {
    const now = nowMs();
    const r = resolveRange(f, now);
    const sims = filteredSims(f);
    const label = (b: { start: number; day: string }) => {
      if (r.granularity === "hour") return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", hour: "2-digit", hour12: false }).format(b.start) + ":00";
      return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", day: "2-digit", month: "short" }).format(dayStart(b.day));
    };
    let scheduled = 0;
    const out: SeriesBucket[] = buckets(r, f.shift).map((b) => {
      const closed = isClosedDay(b.day);
      let plannedKg = 0;
      const byFamily: SeriesBucket["byFamily"] = {};
      let produced: number | null = null;
      for (const s of sims) {
        if (r.granularity === "hour") plannedKg += planKg(s, b.start, b.end);
        else plannedKg += integrateRange([s], b.start, b.end, f.shift).plannedKg;
        if (b.start < now) {
          const a = integrateRange([s], b.start, Math.min(b.end, now), r.granularity === "hour" ? "all" : f.shift);
          scheduled += a.plannedMin;
          const kg = goodKg(a);
          produced = (produced ?? 0) + kg;
          const fam = (byFamily[s.def.family] ??= { kg: 0, qty: 0 });
          fam.kg += kg;
          fam.qty += kg / s.def.kgPerUnit;
        }
      }
      return { key: String(b.start), start: iso(b.start), label: label(b), shift: r.granularity === "hour" ? shiftOf(b.start) : null, plannedKg: Math.round(plannedKg), producedKg: produced === null ? null : Math.round(produced), byFamily, closed };
    });
    const plannedTotal = out.reduce((s, b) => s + b.plannedKg, 0);
    return { asOf: asOf(now), closed: plannedTotal === 0 && scheduled === 0 ? closedReason(r, 0) : null, granularity: r.granularity, buckets: out };
  }),

  /** GET /api/production/machines/ */
  machines: (f: Partial<ProdFilters>) => respond<Paginated<MachineSnapshot>>(() => {
    requireMachines();
    const now = nowMs();
    const wos = allWorkOrders(now);
    const results = filteredSims(f).map((s) => snapshot(s, now, wos));
    return { count: results.length, next: null, previous: null, results };
  }),

  /** GET /api/production/machines/:id/ — today's timeline and stops. */
  machine: (id: string) => respond<MachineDetail>(() => {
    requireMachines();
    const now = nowMs();
    const sim = plant(Date.now()).sims.get(id);
    if (!sim) throw new ApiError(404, "errors.notFound");
    const from = dayStart(businessDay(now));
    const timeline: TimelineBand[] = [];
    const stops: StopEvent[] = [];
    for (let i = firstIndex(sim.segments, from); i < sim.segments.length && sim.segments[i].from < now; i++) {
      const s = sim.segments[i];
      const a = Math.max(s.from, from), b = Math.min(s.to, now);
      const last = timeline[timeline.length - 1];
      if (last && last.state === s.state && last.reason === s.reason) last.to = iso(b);
      else timeline.push({ state: s.state, reason: s.reason, from: iso(a), to: iso(b) });
      if (s.scheduled && s.state !== "running" && s.reason) {
        const prev = stops[stops.length - 1];
        if (prev && prev.state === s.state && prev.reason === s.reason && prev.to === iso(s.from)) {
          prev.to = s.to > now ? null : iso(s.to);
          prev.minutes = (Math.min(s.to, now) - new Date(prev.from).getTime()) / MIN;
        } else stops.push({ id: `${id}-${s.from}`, state: s.state, reason: s.reason, from: iso(a), to: s.to > now ? null : iso(s.to), minutes: (b - a) / MIN });
      }
    }
    const acc = integrate(sim, from, now, emptyAcc());
    return {
      ...snapshot(sim, now, allWorkOrders(now)),
      dayStart: iso(from), timeline, stops: stops.reverse(),
      todayKg: Math.round(goodKg(acc)), todayPlannedKg: Math.round(acc.plannedKg),
    };
  }),

  /** GET /api/production/work-orders/?tab=inprogress|atrisk|onhold|due */
  workOrders: (f: Partial<ProdFilters> & { tab?: string }) => respond(() => {
    requireMachines();
    const now = nowMs();
    const today = businessDay(now);
    const ids = new Set(filteredSims(f).map((s) => s.def.id));
    const base = allWorkOrders(now).filter((w) => ids.has(w.lineId));
    const tabs: Record<string, (w: WorkOrder) => boolean> = {
      inprogress: (w) => w.status === "in_progress",
      atrisk: (w) => w.status === "in_progress" && w.risk !== "on_track",
      onhold: (w) => w.status === "on_hold",
      due: (w) => w.status !== "completed" && businessDay(new Date(w.due).getTime()) === today,
    };
    const tab = f.tab && f.tab in tabs ? f.tab : "inprogress";
    const results = base.filter(tabs[tab]).sort((a, b) => a.due.localeCompare(b.due)).map(publicWo);
    const counts = Object.fromEntries(Object.entries(tabs).map(([k, fn]) => [k, base.filter(fn).length]));
    return { count: results.length, next: null, previous: null, results, counts } as Paginated<WorkOrder> & { counts: Record<string, number> };
  }),

  /** GET /api/production/work-orders/:id/ */
  workOrder: (id: string) => respond<WorkOrderDetail>(() => {
    requireMachines();
    const now = nowMs();
    const wo = allWorkOrders(now).find((w) => w.id === id);
    if (!wo) throw new ApiError(404, "errors.notFound");
    const start = new Date(wo.start).getTime();
    const end = Math.min(wo.status === "in_progress" ? now : wo.endedMs ?? start, now);
    const hourly: WorkOrderDetail["hourly"] = [];
    const firstHour = Math.max(Math.floor(start / HOUR) * HOUR, Math.floor(end / HOUR) * HOUR - 23 * HOUR);
    for (let t = firstHour; t < end; t += HOUR) {
      const a = integrate(wo.sim, Math.max(t, start), Math.min(t + HOUR, end), emptyAcc());
      const kg = goodKg(a);
      hourly.push({ start: iso(t), kg: Math.round(kg), qty: wo.unit === "kg" ? Math.round(kg) : Math.round((kg / wo.sim.def.kgPerUnit) * 10) / 10 });
    }
    const acc = integrate(wo.sim, start, end, emptyAcc());
    const scale = acc.rejectKg > 0 ? wo.rejectKg / acc.rejectKg : 0;
    const rejections = (Object.entries(acc.scrap) as [ScrapReason, number][])
      .map(([reason, kg]) => ({ reason, kg: Math.round(kg * scale), qty: wo.unit === "kg" ? Math.round(kg * scale) : Math.round((kg * scale) / wo.sim.def.kgPerUnit) }))
      .filter((x) => x.kg > 0)
      .sort((a, b) => b.kg - a.kg);
    return { ...publicWo(wo), hourly, rejections, scrapCostFils: canCost() ? wo.rejectKg * SCRAP_COST_FILS_PER_KG : null };
  }),

  /** GET /api/production/losses/ — downtime and scrap Pareto. */
  losses: (f: ProdFilters) => respond<LossesResponse>(() => {
    if (prodDevFlags.failWidget.get()) throw new ApiError(500, "errors.server");
    const now = nowMs();
    const r = resolveRange(f, now);
    const acc = integrateRange(filteredSims(f), r.from, r.to, f.shift);
    const downtime = pareto((Object.entries(acc.stops) as [StopReason, number][]).map(([reason, value]) => ({ reason, value: Math.round(value) })));
    const scrap = pareto((Object.entries(acc.scrap) as [ScrapReason, number][]).map(([reason, value]) => ({ reason, value: Math.round(value) })));
    return {
      asOf: asOf(now), closed: closedReason(r, acc.plannedMin), downtime, scrap,
      downtimeTotalMin: Math.round(Object.values(acc.stops).reduce((s, v) => s + (v ?? 0), 0)),
      scrapTotalKg: Math.round(acc.rejectKg), producedKg: Math.round(acc.producedKg),
      scrapCostFils: canCost() ? Math.round(acc.rejectKg * SCRAP_COST_FILS_PER_KG) : null,
    };
  }),

  /** GET /api/production/attention/ */
  attention: (f: Partial<ProdFilters>) => respond<AttentionResponse>(() => {
    const now = nowMs();
    const sims = filteredSims(f);
    const ids = new Set(sims.map((s) => s.def.id));
    const wos = allWorkOrders(now).filter((w) => ids.has(w.lineId));
    const items: AttentionItem[] = [];
    for (const s of sims) {
      const snap = snapshot(s, now, []);
      const mins = (now - new Date(snap.stateSince).getTime()) / MIN;
      if (snap.state === "down" && mins > 30) items.push({ id: `down-${s.def.id}`, kind: "machine_down", severity: "high", since: snap.stateSince, ref: s.def.id, vars: { machine: s.def.name, reason: snap.reason ?? "" } });
    }
    for (const w of wos) {
      if (w.status === "in_progress" && w.risk === "late") items.push({ id: `late-${w.id}`, kind: "wo_late", severity: "high", since: w.due, ref: w.id, vars: { wo: w.no, line: w.lineName } });
      if ((w.status === "in_progress" || w.status === "released") && !w.materialReady)
        items.push({ id: `mat-${w.id}`, kind: "material", severity: w.status === "in_progress" ? "high" : "medium", since: w.start, ref: w.id, vars: { wo: w.no, line: w.lineName } });
      if (w.status === "qc") items.push({ id: `qc-${w.id}`, kind: "qc_hold", severity: "medium", since: iso(w.endedMs ?? now), ref: w.id, vars: { wo: w.no, product: w.product } });
    }
    // Current shift (after its first hour) and the previous one, below 80% of plan.
    const curDay = businessDay(now);
    const curShift = shiftOf(now);
    const prev = curShift === "night" ? { day: curDay, shift: "day" as const } : { day: addDaysIso(curDay, -1), shift: "night" as const };
    for (const sh of [{ day: curDay, shift: curShift }, prev]) {
      if (f.shift && f.shift !== "all" && f.shift !== sh.shift) continue;
      const a = shiftStart(sh.day, sh.shift);
      const b = Math.min(a + 12 * HOUR, now);
      if (b - a < HOUR) continue;
      const acc = integrateRange(sims, a, b, "all");
      const pct = attainment(goodKg(acc), acc.plannedKg);
      if (pct !== null && pct < 0.8 && acc.plannedMin > 0)
        items.push({ id: `shift-${sh.day}-${sh.shift}`, kind: "shift_below", severity: pct < 0.6 ? "high" : "medium", since: iso(a), ref: null, vars: { shift: sh.shift, day: sh.day, pct: Math.round(pct * 100), current: sh.shift === curShift && sh.day === curDay ? 1 : 0 } });
    }
    const rank = { high: 0, medium: 1, low: 2 };
    items.sort((x, y) => rank[x.severity] - rank[y.severity] || x.since.localeCompare(y.since));
    return { asOf: asOf(now), items };
  }),

  /** GET /api/production/floor/ — header "On the floor" pill (same work-order data as the dashboard). */
  floor: () => respond<FloorStatus>(() => {
    const now = nowMs();
    const wip = allWorkOrders(now).filter((w) => w.status === "in_progress");
    const onTrack = wip.filter((w) => w.risk === "on_track").length;
    return { asOf: asOf(now), floor: wip.length, onTrack, behind: wip.length - onTrack };
  }),
};

function snapshot(sim: MachineSim, now: number, wos: WoInternal[]): MachineSnapshot {
  const { seg, i } = machineAt(sim, now);
  let since = seg.from;
  for (let k = i - 1; k >= 0; k--) {
    const p = sim.segments[k];
    if (p.state !== seg.state || p.reason !== seg.reason || p.to !== since) break;
    since = p.from;
  }
  const wo = wos.find((w) => w.lineId === sim.def.id && w.status === "in_progress");
  const lag = SIGNAL_LAG_MIN[sim.def.id];
  return {
    id: sim.def.id, name: sim.def.name, family: sim.def.family, unit: FAMILY_UNIT[sim.def.family],
    state: seg.state, reason: seg.reason, stateSince: iso(since),
    lastSignalAt: iso(lag ? Math.min(now, plant(Date.now()).loadNow) - lag * MIN : now - ((sim.def.idealKgPerHour * 7) % 50) * 1000),
    speed: seg.state === "running" ? Math.round(((sim.def.idealKgPerHour * seg.perf) / sim.def.kgPerUnit) * 10) / 10 : 0,
    onShift: seg.scheduled,
    currentWo: wo ? { id: wo.id, no: wo.no, product: wo.product, unit: wo.unit, plannedQty: wo.plannedQty, producedQty: wo.producedQty } : null,
  };
}

/** Earliest business day with data (custom range picker minimum). */
export const firstDataDay = () => businessDay(plant(Date.now()).start);

/** Machine list for filter dropdowns (static config). */
export const MACHINE_OPTIONS = MACHINES.map((m) => ({ id: m.id, name: m.name, family: m.family }));
