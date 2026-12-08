/** Production dashboard domain types. Shapes mirror the planned DRF endpoints under /api/production/. */

export const FAMILIES = ["wire", "coating", "chainlink", "mesh", "palisade", "gabion"] as const;
export type Family = (typeof FAMILIES)[number];
export type Unit = "kg" | "rolls" | "panels" | "pcs";
/** Primary unit per product family. Quantities are never summed across families; kg is the common unit. */
export const FAMILY_UNIT: Record<Family, Unit> = {
  wire: "kg", coating: "kg", chainlink: "rolls", mesh: "panels", palisade: "pcs", gabion: "pcs",
};

export type ShiftId = "day" | "night";
export const SHIFTS: { id: ShiftId; startHour: number }[] = [
  { id: "day", startHour: 7 },
  { id: "night", startHour: 19 },
];

export type MachineState = "running" | "idle" | "down" | "setup" | "maintenance";
export const MACHINE_STATES: MachineState[] = ["down", "setup", "maintenance", "idle", "running"];

export const DOWNTIME_REASONS = [
  "wire_break", "die_change", "material_shortage", "mechanical", "electrical", "no_operator", "quality_hold", "power_dip",
] as const;
export type DowntimeReason = (typeof DOWNTIME_REASONS)[number];
/** Reasons attached to non-running states (down reasons + setup/maintenance/off-shift). */
export type StopReason = DowntimeReason | "changeover" | "planned_maintenance" | "off_shift" | "waiting";

export const SCRAP_REASONS = [
  "wire_break", "coating_thickness", "weld_failure", "dimension", "surface_damage", "bare_spots", "punch_misalignment", "packaging",
] as const;
export type ScrapReason = (typeof SCRAP_REASONS)[number];

export interface MachineDef {
  id: string;
  name: string;
  family: Family;
  /** kg per primary unit (1 for kg families). */
  kgPerUnit: number;
  idealKgPerHour: number;
  shifts: ShiftId[];
}

/* ---------- Filters (URL-synced) ---------- */
export type RangeKey = "today" | "yesterday" | "week" | "month" | "custom";
export interface ProdFilters {
  range: RangeKey;
  /** yyyy-MM-dd, custom range only. */
  from?: string;
  to?: string;
  shift: "all" | ShiftId;
  line?: string;
  family?: Family;
}

/* ---------- Aggregates ---------- */
export interface Metrics {
  /** Plan for the elapsed scheduled time. */
  plannedKg: number;
  /** Total output incl. rejects. */
  producedKg: number;
  rejectKg: number;
  /** Scheduled (planned production) minutes elapsed. */
  plannedMin: number;
  runMin: number;
  /** Ideal output for the run time (performance denominator). */
  idealKg: number;
  woCompleted: number;
  woOnTime: number;
}

/** Why there is nothing to show: plant closed, no shift in the selection, or outside the data we hold. */
export type ClosedReason = "friday" | "no_shift" | "no_data" | null;

export interface KpiResponse {
  asOf: string;
  closed: ClosedReason;
  current: Metrics;
  previous: Metrics;
  /** One entry per bucket (hour or day) — sparklines. */
  series: Metrics[];
  machinesTotal: number;
  machinesRunning: number;
  machinesRunningPrev: number;
  runningSeries: number[];
  behind: number;
  behindPrev: number;
  behindSeries: number[];
}

export interface SeriesBucket {
  key: string;
  /** ISO start of the hour / business day. */
  start: string;
  label: string;
  shift: ShiftId | null;
  plannedKg: number;
  /** null = still in the future. */
  producedKg: number | null;
  byFamily: Partial<Record<Family, { kg: number; qty: number }>>;
  closed: boolean;
}
export interface SeriesResponse {
  asOf: string;
  closed: ClosedReason;
  granularity: "hour" | "day";
  buckets: SeriesBucket[];
}

export interface WoRef { id: string; no: string; product: string; unit: Unit; plannedQty: number; producedQty: number }

export interface MachineSnapshot {
  recordedStatus?: string;
  /** Master status has no telemetry feed until execution/output milestones. */
  telemetryAvailable?: boolean;
  id: string;
  name: string;
  family: Family;
  unit: Unit;
  state: MachineState;
  reason: StopReason | null;
  stateSince: string;
  lastSignalAt: string;
  /** Primary units per hour (0 when stopped). */
  speed: number;
  onShift: boolean;
  currentWo: WoRef | null;
}

export interface TimelineBand { state: MachineState; reason: StopReason | null; from: string; to: string }
export interface StopEvent { id: string; state: MachineState; reason: StopReason; from: string; to: string | null; minutes: number }
export interface MachineDetail extends MachineSnapshot {
  dayStart: string;
  timeline: TimelineBand[];
  stops: StopEvent[];
  todayKg: number;
  todayPlannedKg: number;
}

export type WoStatus = "planned" | "released" | "in_progress" | "on_hold" | "qc" | "completed";
export type Risk = "on_track" | "at_risk" | "late";

export interface WorkOrder {
  id: string;
  no: string;
  product: string;
  family: Family;
  customer: string;
  soRef: string;
  lineId: string;
  lineName: string;
  unit: Unit;
  plannedQty: number;
  producedQty: number;
  plannedKg: number;
  producedKg: number;
  rejectKg: number;
  start: string;
  due: string;
  completedAt: string | null;
  status: WoStatus;
  materialReady: boolean;
  /** In-progress only. */
  risk: Risk | null;
  etaAt: string | null;
  /** kg/h used for the risk projection. */
  rateKgPerHour: number | null;
  /** Fils; null without `production.cost`. */
  valueFils: number | null;
}
export interface WorkOrderDetail extends WorkOrder {
  hourly: { start: string; kg: number; qty: number }[];
  rejections: { reason: ScrapReason; kg: number; qty: number }[];
  scrapCostFils: number | null;
}

export interface LossRow<R extends string> { reason: R | "other"; value: number; pct: number; cumPct: number }
export interface LossesResponse {
  asOf: string;
  closed: ClosedReason;
  downtime: LossRow<StopReason>[];
  scrap: LossRow<ScrapReason>[];
  downtimeTotalMin: number;
  scrapTotalKg: number;
  producedKg: number;
  /** Fils; null without `production.cost`. */
  scrapCostFils: number | null;
}

export type Severity = "high" | "medium" | "low";
export type AttentionKind = "machine_down" | "wo_late" | "material" | "qc_hold" | "shift_below";
export interface AttentionItem {
  id: string;
  kind: AttentionKind;
  severity: Severity;
  since: string;
  /** Machine id or work-order id. */
  ref: string | null;
  vars: Record<string, string | number>;
}
export interface AttentionResponse { asOf: string; items: AttentionItem[] }

export interface FloorStatus { asOf: string; floor: number; onTrack: number; behind: number }

/* Milestone A: API quantities remain decimal strings. revision is the engineering version;
   version is the core optimistic concurrency token. */
export type ProductionEntity = "work-centres" | "machines" | "operators" | "shifts" | "calendars" | "holidays" | "reason-codes" | "routings" | "routing-operations" | "boms" | "bom-lines";
export type MachineStatus = "AVAILABLE" | "RUNNING" | "IDLE" | "BREAKDOWN" | "MAINTENANCE" | "RETIRED";
export interface ProductionRecord {
  id: number; version: number; is_active: boolean; created_at: string; updated_at: string;
  code?: string; name?: string; full_name?: string; employee_code?: string;
  item?: number; revision?: number; status?: string; work_centre?: number;
  machine_type?: string; capacity_per_hour?: string | null; capacity_uom?: number | null;
  quantity?: string; qty_base?: string; base_quantity?: string; base_uom?: number;
  bom?: number; routing?: number | null; sequence?: number; component?: number;
  [key: string]: unknown;
}
export interface ProductionRequirement {
  item_id: number; item_code: string; qty_base: string; uom_id: number;
  operation_sequence: number | null; level: number; path: number[];
}
export interface MachineLog extends ProductionRecord {
  from_status: string; to_status: string; note: string; reason: number | null;
  started_at: string; ended_at: string | null;
}
export interface ProductionField {
  key: string; label: string; type?: "text" | "number" | "time" | "date" | "bool" | "select" | "multi";
  required?: boolean; options?: { value: string | number; label: string }[];
  source?: ProductionEntity | "uoms" | "locations" | "items" | "components" | "operations";
  default?: string | number | boolean | number[];
}
