import { apiRequest } from "../../../shared/auth/api";
import { useMockProduction } from "./engineering";
import { engineeringApi } from "./engineering";
import { workOrderApi, mockBookingsSnapshot } from "./workOrders";
import type { CapacityCell } from "../types";

const BASE = "/api/v1/production/work-orders/capacity/";

export interface CapacityParams {
  work_centre_ids?: number[];
  date_from: string;
  date_to: string;
}

export interface CapacityBooking {
  workOrderId: number;
  workOrderNumber: string;
  sequence: number;
  name: string;
  machine: number | null;
  qty: string;
  planned_start: string;
  planned_end: string;
}

function overlapsDay(start: string | null, end: string | null, dayStartMs: number, dayEndMs: number) {
  if (!start || !end) return false;
  const s = new Date(start).getTime();
  const e = new Date(end).getTime();
  return s < dayEndMs && e > dayStartMs;
}

function overlapMinutes(start: string, end: string, dayStartMs: number, dayEndMs: number) {
  const s = Math.max(new Date(start).getTime(), dayStartMs);
  const e = Math.min(new Date(end).getTime(), dayEndMs);
  return Math.max(0, (e - s) / 60000);
}

export const capacityApi = {
  async list(params: CapacityParams): Promise<CapacityCell[]> {
    if (useMockProduction) return mockCapacity(params);
    const query = new URLSearchParams({ date_from: params.date_from, date_to: params.date_to });
    for (const id of params.work_centre_ids ?? []) query.append("work_centre_ids", String(id));
    return apiRequest<CapacityCell[]>(`${BASE}?${query}`);
  },

  /**
   * `CapacitySerializer` only returns totals per work centre/day, not the individual bookings
   * (no work-order `work_centre` filter either, same gap noted on the Work Orders list page), so the
   * side panel falls back to a bounded scan of work orders whose planned_start is on/before the day
   * and filters their operations client-side. TODO: ask backend for a real bookings-by-cell endpoint
   * so this doesn't have to re-fetch work orders.
   */
  async bookings(workCentreId: number, date: string): Promise<CapacityBooking[]> {
    const dayStartMs = new Date(`${date}T00:00:00`).getTime();
    const dayEndMs = dayStartMs + 24 * 60 * 60 * 1000;
    if (useMockProduction) {
      return mockBookingsSnapshot()
        .filter((b) => b.work_centre === workCentreId && overlapsDay(b.planned_start, b.planned_end, dayStartMs, dayEndMs))
        .map((b) => ({
          workOrderId: b.workOrderId,
          workOrderNumber: b.workOrderNumber,
          sequence: b.sequence,
          name: b.name,
          machine: b.planned_machine,
          qty: b.qty,
          planned_start: b.planned_start as string,
          planned_end: b.planned_end as string,
        }))
        .sort((a, b) => a.planned_start.localeCompare(b.planned_start));
    }
    const matches: CapacityBooking[] = [];
    for (let page = 1; page <= 5; page += 1) {
      const batch = await workOrderApi.list({ planned_start__lte: `${date}T23:59:59`, page, page_size: 100 });
      for (const wo of batch.results) {
        for (const op of wo.operations) {
          if (op.work_centre === workCentreId && overlapsDay(op.planned_start, op.planned_end, dayStartMs, dayEndMs)) {
            matches.push({
              workOrderId: wo.id,
              workOrderNumber: wo.number,
              sequence: op.sequence,
              name: op.name,
              machine: op.planned_machine,
              qty: wo.qty,
              planned_start: op.planned_start as string,
              planned_end: op.planned_end as string,
            });
          }
        }
      }
      if (!batch.next) break;
    }
    return matches.sort((a, b) => a.planned_start.localeCompare(b.planned_start));
  },
};

/** Demo-only stand-in: Fri/Sat treated as non-working (0 available minutes, "Closed"), weekdays
 * get a flat 8h/machine-less window; booked minutes come from the same mock work-order operations
 * the Work Orders page registers. Does not reproduce the real shift/holiday calendar or per-machine
 * capacity used by `services/planning.capacity_load`. */
async function mockCapacity(params: CapacityParams): Promise<CapacityCell[]> {
  const centres = await engineeringApi.list("work-centres");
  const ids = params.work_centre_ids?.length ? params.work_centre_ids : centres.filter((c) => c.is_active).map((c) => c.id);
  const bookings = mockBookingsSnapshot();
  const result: CapacityCell[] = [];
  const start = new Date(`${params.date_from}T00:00:00`);
  const end = new Date(`${params.date_to}T00:00:00`);
  for (let day = start; day.getTime() <= end.getTime(); day = new Date(day.getTime() + 86_400_000)) {
    const dayStartMs = day.getTime();
    const dayEndMs = dayStartMs + 86_400_000;
    const weekday = day.getDay();
    const isClosed = weekday === 5 || weekday === 6;
    const date = day.toISOString().slice(0, 10);
    for (const centre of centres.filter((c) => ids.includes(c.id))) {
      const available = isClosed ? 0 : 480;
      const booked = bookings
        .filter((b) => b.work_centre === centre.id && overlapsDay(b.planned_start, b.planned_end, dayStartMs, dayEndMs))
        .reduce((sum, b) => sum + overlapMinutes(b.planned_start as string, b.planned_end as string, dayStartMs, dayEndMs), 0);
      result.push({
        work_centre_id: centre.id,
        work_centre_name: centre.name ?? `Work centre ${centre.id}`,
        date,
        available_minutes: String(available),
        booked_minutes: String(Math.round(booked)),
        utilisation_pct: available ? String(((booked / available) * 100).toFixed(2)) : booked ? null : "0",
      });
    }
  }
  return result;
}
