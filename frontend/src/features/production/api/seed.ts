/**
 * Seeded plant simulation for the mock production API. Only `api/index.ts` imports this file.
 * Deterministic (seeded PRNG) state timelines per machine; output, downtime and rejects are derived
 * from them so every widget reads the same numbers.
 */
import { businessDay, DAY, dayStart, HOUR, isClosedDay, MIN, addDaysIso, shiftStart } from "../lib/production";
import type { DowntimeReason, Family, MachineDef, MachineState, ScrapReason, ShiftId, StopReason } from "../types";

export const MACHINES: MachineDef[] = [
  { id: "WD-1", name: "Wire drawing 1", family: "wire", kgPerUnit: 1, idealKgPerHour: 1400, shifts: ["day", "night"] },
  { id: "WD-2", name: "Wire drawing 2", family: "wire", kgPerUnit: 1, idealKgPerHour: 1200, shifts: ["day", "night"] },
  { id: "GAL-1", name: "Galvanizing", family: "coating", kgPerUnit: 1, idealKgPerHour: 1800, shifts: ["day", "night"] },
  { id: "PVC-1", name: "PVC coating", family: "coating", kgPerUnit: 1, idealKgPerHour: 650, shifts: ["day", "night"] },
  { id: "CL-1", name: "Chain link 1", family: "chainlink", kgPerUnit: 58, idealKgPerHour: 348, shifts: ["day", "night"] },
  { id: "CL-2", name: "Chain link 2", family: "chainlink", kgPerUnit: 58, idealKgPerHour: 348, shifts: ["day", "night"] },
  { id: "CL-3", name: "Chain link 3", family: "chainlink", kgPerUnit: 64, idealKgPerHour: 320, shifts: ["day"] },
  { id: "WM-1", name: "Welded mesh line", family: "mesh", kgPerUnit: 22, idealKgPerHour: 1320, shifts: ["day", "night"] },
  { id: "PAL-1", name: "Palisade cut/punch", family: "palisade", kgPerUnit: 3.2, idealKgPerHour: 704, shifts: ["day"] },
  { id: "GAB-1", name: "Gabion", family: "gabion", kgPerUnit: 18, idealKgPerHour: 540, shifts: ["day"] },
  { id: "PC-1", name: "Powder coating", family: "coating", kgPerUnit: 1, idealKgPerHour: 500, shifts: ["day"] },
];
/** Plan assumes 85% of ideal rate during scheduled time. */
export const PLAN_EFFICIENCY = 0.85;
/** Machines whose PLC signal is lagging (demo "No signal" badge). */
export const SIGNAL_LAG_MIN: Record<string, number> = { "GAB-1": 14 };

const PRODUCTS: Record<string, string[]> = {
  "WD-1": ["GI wire 2.50 mm", "HT wire 4.00 mm", "Black annealed wire 1.60 mm"],
  "WD-2": ["GI wire 3.15 mm", "Binding wire 1.25 mm"],
  "GAL-1": ["Galvanized wire 2.50 mm Zn 60", "Galvanized wire 3.15 mm Zn 240"],
  "PVC-1": ["PVC coated wire 2.5/3.5 mm green", "PVC coated wire 2.0/3.0 mm black"],
  "CL-1": ["Chain link 50×50 2.5 mm × 2.0 m", "Chain link 60×60 3.0 mm × 1.8 m"],
  "CL-2": ["Chain link 50×50 PVC 2.5/3.5 × 2.0 m", "Chain link 75×75 3.0 mm × 2.4 m"],
  "CL-3": ["Chain link 50×50 3.0 mm × 3.0 m"],
  "WM-1": ["Welded mesh panel 2.5×2.0 m 4 mm", "358 security panel 2.5×2.4 m"],
  "PAL-1": ["W-section pale 2.4 m", "D-section pale 1.8 m"],
  "GAB-1": ["Gabion box 2×1×1 m", "Gabion mattress 3×2×0.3 m"],
  "PC-1": ["Powder coat — pales RAL 6005", "Powder coat — mesh panels RAL 9005"],
};
const CUSTOMERS = [
  "Al Noor Contracting", "Gulf Crest Builders", "Desert Rose Developments", "Marina Fencing Trading",
  "Sahara Infra LLC", "Palm Grove Landscaping", "Emirates Ridge Contracting", "Hatta Agro Farms",
];
/** Selling price per primary unit, fils. */
export const PRICE_FILS: Record<Family, number> = { wire: 420, coating: 510, chainlink: 31_000, mesh: 9_500, palisade: 2_800, gabion: 12_000 };
/** Scrap material cost per kg, fils. */
export const SCRAP_COST_FILS_PER_KG = 340;
const SCRAP_BY_FAMILY: Record<Family, ScrapReason[]> = {
  wire: ["wire_break", "dimension", "surface_damage"],
  coating: ["coating_thickness", "bare_spots", "surface_damage"],
  chainlink: ["wire_break", "dimension", "packaging"],
  mesh: ["weld_failure", "dimension", "surface_damage"],
  palisade: ["punch_misalignment", "dimension", "surface_damage"],
  gabion: ["weld_failure", "packaging", "dimension"],
};
const DOWN_REASONS: [DowntimeReason, number][] = [
  ["wire_break", 26], ["mechanical", 18], ["material_shortage", 14], ["electrical", 10], ["die_change", 12], ["no_operator", 8], ["quality_hold", 7], ["power_dip", 5],
];

/* ---------- PRNG ---------- */
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);
const pick = <T,>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
function weighted<T>(r: () => number, xs: [T, number][]) {
  let x = r() * xs.reduce((s, [, w]) => s + w, 0);
  for (const [v, w] of xs) if ((x -= w) <= 0) return v;
  return xs[0][0];
}

/* ---------- Timelines ---------- */
export interface Segment {
  from: number;
  to: number;
  state: MachineState;
  reason: StopReason | null;
  /** Running only: share of ideal rate, reject share and reason. */
  perf: number;
  rejectRate: number;
  scrap: ScrapReason | null;
  scheduled: boolean;
}
export interface Window { from: number; to: number; shift: ShiftId; day: string }
export interface MachineSim { def: MachineDef; windows: Window[]; segments: Segment[] }

const HISTORY_DAYS = 75;
const FUTURE_DAYS = 3;

/** Scheduled shift windows (Fridays closed; some lines run day shift only). */
function windowsFor(def: MachineDef, fromDay: string, days: number): Window[] {
  const out: Window[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDaysIso(fromDay, i);
    if (isClosedDay(day)) continue;
    for (const shift of def.shifts) {
      const from = shiftStart(day, shift);
      out.push({ from, to: from + 12 * HOUR, shift, day });
    }
  }
  return out;
}

function simulate(def: MachineDef, windows: Window[], start: number, end: number): Segment[] {
  const r = mulberry32(hash(def.id));
  const segs: Segment[] = [];
  const push = (s: Omit<Segment, "perf" | "rejectRate" | "scrap" | "scheduled"> & Partial<Segment>) =>
    segs.push({ perf: 0, rejectRate: 0, scrap: null, scheduled: true, ...s });
  const family = def.family;
  let cursor = start;
  for (const w of windows) {
    if (w.from > cursor) segs.push({ from: cursor, to: w.from, state: "idle", reason: "off_shift", perf: 0, rejectRate: 0, scrap: null, scheduled: false });
    let t = w.from;
    if (r() < 0.35) { const d = (8 + r() * 20) * MIN; push({ from: t, to: t + d, state: "setup", reason: "changeover" }); t += d; }
    while (t < w.to) {
      const run = Math.max(15, -Math.log(1 - r()) * 105) * MIN;
      const perf = 0.8 + r() * 0.19;
      const rejectRate = 0.004 + r() * r() * 0.05;
      push({ from: t, to: Math.min(t + run, w.to), state: "running", reason: null, perf, rejectRate, scrap: pick(r, SCRAP_BY_FAMILY[family]) });
      t += run;
      if (t >= w.to) break;
      const k = r();
      let state: MachineState, reason: StopReason, dur: number;
      if (k < 0.42) { state = "down"; reason = weighted(r, DOWN_REASONS); dur = r() < 0.1 ? 80 + r() * 150 : 6 + r() * 45; }
      else if (k < 0.7) { state = "idle"; reason = "waiting"; dur = 5 + r() * 20; }
      else if (k < 0.93) { state = "setup"; reason = "changeover"; dur = 15 + r() * 35; }
      else { state = "maintenance"; reason = "planned_maintenance"; dur = 30 + r() * 60; }
      push({ from: t, to: Math.min(t + dur * MIN, w.to), state, reason });
      t += dur * MIN;
    }
    cursor = w.to;
  }
  if (cursor < end) segs.push({ from: cursor, to: end, state: "idle", reason: "off_shift", perf: 0, rejectRate: 0, scrap: null, scheduled: false });
  return segs;
}

/** Replace [from,to) with a fixed state, if it falls inside scheduled time (demo storyline). */
function force(sim: MachineSim, from: number, to: number, state: MachineState, reason: StopReason | null) {
  const inside = sim.windows.some((w) => w.from <= from && to <= w.to);
  if (!inside) return;
  const out: Segment[] = [];
  for (const s of sim.segments) {
    if (s.to <= from || s.from >= to) { out.push(s); continue; }
    if (s.from < from) out.push({ ...s, to: from });
    if (s.to > to) out.push({ ...s, from: to });
  }
  const template = sim.segments.find((s) => s.state === "running")!;
  out.push({ from, to, state, reason, perf: state === "running" ? template.perf : 0, rejectRate: state === "running" ? template.rejectRate : 0, scrap: state === "running" ? template.scrap : null, scheduled: true });
  sim.segments = out.sort((a, b) => a.from - b.from);
}

/* ---------- Work-order definitions (stable per machine & index) ---------- */
export interface WoDef {
  key: string;
  machineId: string;
  product: string;
  customer: string;
  soRef: string;
  plannedUnits: number;
  plannedKg: number;
  /** Due = start + estimated duration × factor (< 1 → tight). */
  dueFactor: number;
  /** Stops at this share of plan and goes on hold. */
  holdAt: number | null;
  qcHold: boolean;
  materialReady: boolean;
  overrun: number;
}
export function woDef(def: MachineDef, index: number): WoDef {
  const r = mulberry32(hash(`${def.id}#${index}`));
  const hours = 10 + r() * 26;
  const units = Math.max(1, Math.round((def.idealKgPerHour * PLAN_EFFICIENCY * hours) / def.kgPerUnit / (def.kgPerUnit === 1 ? 100 : 5)) * (def.kgPerUnit === 1 ? 100 : 5));
  return {
    key: `${def.id}-${index}`,
    machineId: def.id,
    product: pick(r, PRODUCTS[def.id]),
    customer: pick(r, CUSTOMERS),
    soRef: `SO-26-${String(300 + Math.floor(r() * 600)).padStart(4, "0")}`,
    plannedUnits: units,
    plannedKg: units * def.kgPerUnit,
    dueFactor: 1.05 + r() * 0.55,
    holdAt: r() < 0.05 ? 0.25 + r() * 0.4 : null,
    qcHold: r() < 0.35,
    materialReady: r() > 0.12,
    overrun: 1 + (r() < 0.2 ? r() * 0.06 : 0),
  };
}

/* ---------- Build ---------- */
let built: { sims: Map<string, MachineSim>; start: number; end: number; loadNow: number } | null = null;

export function plant(loadNow: number) {
  if (built) return built;
  const today = businessDay(loadNow);
  const firstDay = addDaysIso(today, -HISTORY_DAYS);
  const start = dayStart(firstDay);
  const end = dayStart(today) + FUTURE_DAYS * DAY;
  const sims = new Map<string, MachineSim>();
  for (const def of MACHINES) {
    const windows = windowsFor(def, firstDay, HISTORY_DAYS + FUTURE_DAYS);
    sims.set(def.id, { def, windows, segments: simulate(def, windows, start, end) });
  }
  // Storyline around "now" so the board always has something to show.
  const n = loadNow;
  force(sims.get("CL-2")!, n - 48 * MIN, n + 55 * MIN, "down", "mechanical");
  force(sims.get("WD-2")!, n - 9 * MIN, n + 20 * MIN, "down", "wire_break");
  force(sims.get("PVC-1")!, n - 14 * MIN, n + 25 * MIN, "setup", "changeover");
  force(sims.get("GAL-1")!, n - 95 * MIN, n + 80 * MIN, "running", null);
  force(sims.get("WM-1")!, n - 70 * MIN, n + 60 * MIN, "running", null);
  force(sims.get("PC-1")!, n - 30 * MIN, n + 40 * MIN, "maintenance", "planned_maintenance");
  built = { sims, start, end, loadNow };
  return built;
}
