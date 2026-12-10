import { apiRequest } from "../../../shared/auth/api";
import { useMockProduction } from "./engineering";
import type { DashboardParams, DashboardResponse } from "../types";

const BASE = "/api/v1/production/dashboard/";

function mockResponse(): DashboardResponse {
  // Demo mode has no running backend to aggregate from — show real zeros, honestly
  // labelled as a demo workspace, rather than a simulated timeline that looks live.
  return {
    planned_base: "0.0000",
    good_base: "0.0000",
    rejected_base: "0.0000",
    scrap_base: "0.0000",
    accepted_base: "0.0000",
    rejection_pct: "0.00",
    scrap_pct: "0.00",
    on_time_pct: "0.00",
    availability_pct: "0.00",
    performance_pct: "0.00",
    quality_pct: "0.00",
    oee_pct: "0.00",
    machines: [],
    at_risk_work_orders: [],
    losses: [],
    downtime: [],
    downtime_total_minutes: "0.0",
    output_per_day: [],
    granularity: "day",
    output_series: [],
  };
}

export const dashboardApi = {
  async get(params: DashboardParams = {}): Promise<DashboardResponse> {
    if (useMockProduction) return mockResponse();
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") query.set(key, String(value));
    const qs = query.toString();
    return apiRequest<DashboardResponse>(`${BASE}${qs ? `?${qs}` : ""}`);
  },
};
