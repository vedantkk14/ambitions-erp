import { apiRequest } from "../../../shared/auth/api";
import { engineeringApi } from "./engineering";
import { businessDay, dayStart } from "../lib/production";
import type {
  Family,
  MachineDetail,
  MachineSnapshot,
  MachineState,
  ProdFilters,
  ProductionRecord,
} from "../types";

const families: Record<string, Family> = {
  WIRE_DRAWING: "wire",
  WEAVING: "chainlink",
  WELDING: "mesh",
  COATING: "coating",
  FABRICATION: "palisade",
};
const states: Record<string, MachineState> = {
  RUNNING: "running",
  BREAKDOWN: "down",
  MAINTENANCE: "maintenance",
};
const family = (type: unknown): Family => families[String(type)] ?? "wire";
const state = (value: unknown): MachineState => states[String(value)] ?? "idle";
function snapshot(row: ProductionRecord): MachineSnapshot {
  return {
    id: String(row.id),
    name: row.name ?? row.code ?? String(row.id),
    family: family(row.machine_type),
    unit: "kg",
    state: state(row.status),
    recordedStatus: row.status,
    reason: null,
    stateSince: String(row.status_since ?? row.created_at),
    lastSignalAt: row.updated_at,
    speed: 0,
    onShift: true,
    currentWo: null,
    telemetryAvailable: false,
  };
}
export async function realMachines(filters: Partial<ProdFilters>) {
  const rows = await engineeringApi.list("machines");
  const results = rows
    .filter((r) => r.is_active && r.status !== "RETIRED")
    .map(snapshot)
    .filter(
      (r) =>
        (!filters.family || r.family === filters.family) &&
        (!filters.line || r.id === filters.line),
    );
  return { count: results.length, next: null, previous: null, results };
}
export async function realMachine(id: string): Promise<MachineDetail> {
  const row = await apiRequest<ProductionRecord>(
    `/api/v1/production/masters/machines/${id}/`,
  );
  const logs = await engineeringApi.timeline(Number(id));
  const now = new Date().toISOString();
  return {
    ...snapshot(row),
    stateSince: logs[0]?.started_at ?? row.created_at,
    dayStart: new Date(dayStart(businessDay(Date.now()))).toISOString(),
    todayKg: 0,
    todayPlannedKg: 0,
    timeline: [...logs]
      .reverse()
      .map((log) => ({
        state: state(log.to_status),
        reason: null,
        from: log.started_at,
        to: log.ended_at ?? now,
      })),
    stops: [],
  };
}
