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

/* Milestone B frontend: production requests + work orders (planning/scheduling). */
export type RequestStatus = "NEW" | "PLANNED" | "IN_PROGRESS" | "ON_HOLD" | "COMPLETED" | "CANCELLED" | "SHORT_CLOSED";
export const REQUEST_STATUSES: RequestStatus[] = ["NEW", "PLANNED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "CANCELLED", "SHORT_CLOSED"];
export type RequestPriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export const REQUEST_PRIORITIES: RequestPriority[] = ["LOW", "NORMAL", "HIGH", "URGENT"];
export type SourceType = "SO" | "MTS";
export type WorkOrderStatus = "DRAFT" | "PLANNED" | "RELEASED" | "IN_PROGRESS" | "COMPLETED" | "CLOSED" | "ON_HOLD" | "CANCELLED";

export interface Actor { id: number; name: string }

export interface ProdRequest {
  id: number;
  number: string;
  source_type: SourceType;
  source_id: number;
  source_line_id: number | null;
  item: number;
  qty: string;
  uom: number;
  qty_base: string;
  required_by: string;
  priority: RequestPriority;
  status: RequestStatus;
  bom: number | null;
  routing: number | null;
  needs_engineering: boolean;
  qty_planned_base: string;
  qty_completed_base: string;
  qty_accepted_base: string;
  notes: string;
  hold_reason: string;
  cancel_reason: string;
  at_risk: boolean;
  at_risk_reasons: string[];
  engineering_reasons: string[];
  expected_completion: string | null;
  version: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  created_by: Actor;
  updated_by: Actor;
}

export interface WorkOrderOperationRow {
  sequence: number;
  name: string;
  work_centre: number;
  planned_machine: number | null;
  planned_start: string | null;
  planned_end: string | null;
  is_qc_point: boolean;
  status?: string;
  [key: string]: unknown;
}

export interface ProdWorkOrder {
  id: number;
  number: string;
  production_request: number;
  item: number;
  qty: string;
  uom: number;
  qty_base: string;
  bom: number;
  routing: number;
  status: WorkOrderStatus;
  priority: RequestPriority;
  planned_start: string | null;
  planned_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
  qty_good_base: string;
  qty_rejected_base: string;
  qty_scrap_base: string;
  qty_accepted_base: string;
  hold_reason: string;
  close_reason: string;
  at_risk: boolean;
  at_risk_reasons: string[];
  operations: WorkOrderOperationRow[];
  version: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface RequestHistoryEntry {
  id: number;
  document_type: string;
  document_id: number;
  from_status: string;
  to_status: string;
  reason: string;
  user: number | null;
  at: string;
}

export interface ProdRequestDetail extends ProdRequest {
  work_orders: ProdWorkOrder[];
  history: RequestHistoryEntry[];
}

export interface PlanSplitInput {
  qty: string;
  planned_start?: string | null;
  machine_overrides?: Record<string, number>;
}

export interface PreviewOperation {
  sequence: number;
  name: string;
  work_centre: number;
  planned_machine: number;
  planned_start: string;
  planned_end: string;
  is_qc_point: boolean;
}
export interface PreviewOrder {
  qty: string;
  qty_base: string;
  planned_start: string;
  planned_end: string;
  at_risk_reasons: string[];
  operations: PreviewOperation[];
}
export interface PlanPreviewResult {
  work_orders: PreviewOrder[];
  signature: string;
  at_risk: boolean;
}

export interface NewRequestInput {
  item: number;
  qty: string;
  uom: number;
  required_by: string;
  priority: RequestPriority;
  notes: string;
}

/* Milestone B frontend, continued: Work Orders page. */
export type MaterialRequestLineStatus = "PENDING" | "RESERVED" | "PARTIAL" | "SHORT";

export interface MaterialRequestLine {
  id: number;
  operation_sequence: number | null;
  item: number;
  uom: number;
  required_base: string;
  reserved_base: string;
  issued_base: string;
  returned_base: string;
  consumed_base: string;
  shortage_base: string;
  /** Free-text purchase requisition reference (`purchase_ref`), not an FK — blank when none raised. */
  purchase_ref: string;
  status: MaterialRequestLineStatus | string;
  available_to_issue: string;
  available_to_return: string;
  wip_base: string;
  version: number;
}

export type MaterialRequestStatus =
  | "DRAFT" | "SUBMITTED" | "PARTIALLY_RESERVED" | "RESERVED"
  | "PARTIALLY_ISSUED" | "ISSUED" | "CLOSED" | "CANCELLED";

export interface MaterialRequest {
  id: number;
  number: string;
  work_order: number;
  status: MaterialRequestStatus | string;
  lines: MaterialRequestLine[];
  version: number;
}

/* Capacity page: GET /api/v1/production/work-orders/capacity/ (CapacitySerializer, per work centre per day). */
export interface CapacityCell {
  work_centre_id: number;
  work_centre_name: string;
  date: string;
  available_minutes: string;
  booked_minutes: string;
  utilisation_pct: string | null;
}

/* Job Cards page: GET/POST /api/v1/production/job-cards/ (JobCardSerializer). Note the serializer
   exposes `operation` only as the WorkOrderOperation id, not sequence/name — resolve those from the
   parent work order's `operations[]` (WorkOrderOperationRow.id). */
export type JobCardStatus = "PENDING" | "READY" | "RUNNING" | "PAUSED" | "DONE" | "CANCELLED";
export const JOB_CARD_STATUSES: JobCardStatus[] = ["PENDING", "READY", "RUNNING", "PAUSED", "DONE", "CANCELLED"];

export interface JobCardTimeLogEntry {
  id: number;
  started_at: string;
  ended_at: string | null;
}

export interface JobCard {
  id: number;
  number: string;
  work_order: number;
  operation: number;
  planned_qty_base: string;
  machine: number | null;
  shift: number | null;
  operators: number[];
  planned_start: string | null;
  planned_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
  status: JobCardStatus | string;
  hold_reason: string;
  is_rework: boolean;
  rework_of: number | null;
  time_logs: JobCardTimeLogEntry[];
  version: number;
}

/* GET /api/v1/production/production-outputs/ (ProductionOutputSerializer) and
   POST job-cards/{id}/record-output/ (OutputInput). `created_by` isn't in the serializer's own
   Meta.fields list but IS always appended by BaseModelSerializer.get_field_names (audit_fields),
   same as `id` — confirmed in apps/core/api.py. */
export interface ProductionOutput {
  id: number;
  job_card: number;
  shift: number | null;
  good_base: string;
  rejected_base: string;
  scrap_base: string;
  rejected_disposed_base: string;
  rejected_reason: number | null;
  scrap_reason: number | null;
  note: string;
  is_correction: boolean;
  corrects: number | null;
  at: string;
  created_by: { id: number; full_name: string } | null;
  version: number;
}

/* QC Queue + Final Inspection. GET/POST /api/v1/production/work-orders/{id}/create-qc-inspection/
   (CreateQCInspectionInput: {version, qty}); GET /api/v1/production/qc-inspections/ (filterset_fields:
   work_order, status — a real server-side filter, unlike most other list endpoints this session found);
   POST /api/v1/production/qc-inspections/{id}/complete/ (CompleteQCInspectionInput). There is NO
   QCChecklistParameter endpoint — `create_qc_inspection` snapshots the item's checklist straight onto
   the new inspection's `results[]` (confirmed in services/qc.py), so the checklist is only ever seen
   through an inspection's own `results`, never fetched separately. The API also does not return an FG
   batch number anywhere (`receive_finished_goods` is called internally with a batch string the response
   never exposes) — surfaced as a TODO rather than guessed at. */
export type QCInspectionStatus = "DRAFT" | "COMPLETED" | "CANCELLED";

export interface QCChecklistParameterRow {
  id: number;
  item_type: number | null;
  material_type: number | null;
  parameter: string;
  method: string;
  min_value: string | null;
  max_value: string | null;
  unit: string;
  mandatory: boolean;
  sequence: number;
}

export interface QCResultRow {
  id: number;
  inspection: number;
  parameter: number;
  parameter_detail: QCChecklistParameterRow;
  value: string;
  passed: boolean | null;
}

export interface QCInspectionRow {
  id: number;
  number: string;
  work_order: number;
  qty_base: string;
  accepted_base: string;
  rework_base: string;
  scrap_base: string;
  status: QCInspectionStatus | string;
  inspector: number | null;
  override_reason: string;
  at: string | null;
  results: QCResultRow[];
  version: number;
}

/* ---------- Production dashboard (GET /api/v1/production/dashboard/) ---------- */
export interface DashboardParams {
  date_from?: string;
  date_to?: string;
  shift?: number;
  work_centre?: number;
}

export interface DashboardMachine {
  machine_id: number;
  code: string;
  name: string;
  work_centre_name: string;
  status: string;
  current_job_card: string | null;
  current_operators: string[];
  status_since: string | null;
  status_reason: string | null;
}

export interface DashboardAtRiskWorkOrder {
  work_order_id: number;
  number: string;
  status: WorkOrderStatus | string;
  reasons: string[];
  item_code: string;
  item_name: string;
  qty_base: string;
  qty_accepted_base: string;
  uom_code: string;
  uom_decimals: number;
  required_by: string;
}

export interface DashboardLossRow {
  reason: string;
  category: "REJECTION" | "SCRAP";
  qty_base: string;
}

export interface DashboardDowntimeRow {
  reason: string;
  minutes: string;
}

export interface DashboardOutputBucket {
  bucket_start: string;
  good_base: string;
  rejected_base: string;
  scrap_base: string;
}

export interface DashboardResponse {
  planned_base: string;
  good_base: string;
  rejected_base: string;
  scrap_base: string;
  accepted_base: string;
  rejection_pct: string;
  scrap_pct: string;
  on_time_pct: string;
  availability_pct: string;
  performance_pct: string;
  quality_pct: string;
  oee_pct: string;
  machines: DashboardMachine[];
  at_risk_work_orders: DashboardAtRiskWorkOrder[];
  losses: DashboardLossRow[];
  downtime: DashboardDowntimeRow[];
  downtime_total_minutes: string;
  output_per_day: { date: string; good_base: string; rejected_base: string; scrap_base: string }[];
  granularity: "hour" | "day";
  output_series: DashboardOutputBucket[];
}
