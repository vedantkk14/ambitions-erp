import { apiRequest } from "../../../shared/auth/api";
import type { Paginated } from "../../../api/http";
import { useMockProduction } from "./engineering";
import {
  allMockMaterialRequests,
  mockCheckAndReserve,
  mockIssueLine,
  mockReturnLine,
} from "./workOrders";
import type { MaterialRequest, MaterialRequestLine } from "../types";

const MR_BASE = "/api/v1/production/material-requests/";
const LINE_BASE = "/api/v1/production/material-request-lines/";

function request<T>(path: string, body?: unknown, method?: string, key?: string): Promise<T> {
  return apiRequest<T>(path, body, method, undefined, key ? { "Idempotency-Key": key } : undefined);
}

/** `MaterialRequestViewSet.filterset_fields` only covers `status`/`work_order`, and
 * `search_fields = ["number"]` — there is no backend filter for item or a date range, and
 * no "has shortage" flag (it's derived from the lines, not a column). Same limitation the
 * Work Orders list hit for its `work_centre` filter: push what the server supports, filter
 * the rest from a bounded client-side scan. TODO: ask backend for real filters at scale. */
export interface MaterialRequestListParams {
  status?: string;
  work_order?: number;
  search?: string;
  page?: number;
  page_size?: number;
}

function clientFilter(rows: MaterialRequest[], params: { hasShortage?: boolean; item?: number; from?: string; to?: string }) {
  return rows.filter((mr) => {
    if (params.hasShortage && !mr.lines.some((l) => Number(l.shortage_base) > 0)) return false;
    if (params.item !== undefined && !mr.lines.some((l) => l.item === params.item)) return false;
    return true;
  });
}

export const materialRequestApi = {
  async list(
    params: MaterialRequestListParams & { hasShortage?: boolean; item?: number; from?: string; to?: string } = {},
  ): Promise<Paginated<MaterialRequest>> {
    const pageSize = params.page_size ?? 20;
    const page = params.page ?? 1;
    if (useMockProduction) {
      let rows = allMockMaterialRequests().filter(
        (mr) =>
          (!params.status || mr.status === params.status) &&
          (!params.work_order || mr.work_order === params.work_order) &&
          (!params.search || mr.number.toLowerCase().includes(params.search.toLowerCase())),
      );
      rows = clientFilter(rows, params);
      const start = (page - 1) * pageSize;
      return {
        count: rows.length,
        next: start + pageSize < rows.length ? "x" : null,
        previous: page > 1 ? "x" : null,
        results: rows.slice(start, start + pageSize),
      };
    }
    const needsClientFilter = params.hasShortage || params.item !== undefined;
    const baseParams = { status: params.status, work_order: params.work_order, search: params.search };
    if (!needsClientFilter) {
      const query = new URLSearchParams();
      for (const [k, v] of Object.entries({ ...baseParams, page, page_size: pageSize })) if (v !== undefined && v !== "") query.set(k, String(v));
      return request<Paginated<MaterialRequest>>(`${MR_BASE}?${query}`);
    }
    const matches: MaterialRequest[] = [];
    for (let p = 1; matches.length < 500; p += 1) {
      const query = new URLSearchParams();
      for (const [k, v] of Object.entries({ ...baseParams, page: p, page_size: 100 })) if (v !== undefined && v !== "") query.set(k, String(v));
      const batch = await request<Paginated<MaterialRequest>>(`${MR_BASE}?${query}`);
      matches.push(...batch.results);
      if (!batch.next) break;
    }
    const filtered = clientFilter(matches, params);
    const start = (page - 1) * pageSize;
    return {
      count: filtered.length,
      next: start + pageSize < filtered.length ? "x" : null,
      previous: page > 1 ? "x" : null,
      results: filtered.slice(start, start + pageSize),
    };
  },

  async detail(id: number): Promise<MaterialRequest> {
    if (useMockProduction) {
      const row = allMockMaterialRequests().find((mr) => mr.id === id);
      if (!row) throw new Error("Material request not found.");
      return row;
    }
    return request<MaterialRequest>(`${MR_BASE}${id}/`);
  },

  /** Re-check stock: no request body (the backend's `check` action takes none). */
  async check(id: number, key: string): Promise<MaterialRequest> {
    if (!useMockProduction) return request<MaterialRequest>(`${MR_BASE}${id}/check/`, undefined, "POST", key);
    return mockCheckAndReserve(id, key);
  },
};

export const materialRequestLineApi = {
  async issue(
    lineId: number,
    data: { version: number; qty: string; location?: number | null; reason?: string },
    key: string,
  ): Promise<MaterialRequestLine> {
    if (!useMockProduction) return request<MaterialRequestLine>(`${LINE_BASE}${lineId}/issue/`, data, "POST", key);
    return mockIssueLine(lineId, data, key);
  },
  async returnMaterial(
    lineId: number,
    data: { version: number; qty: string; location?: number | null; reason: string },
    key: string,
  ): Promise<MaterialRequestLine> {
    if (!useMockProduction) return request<MaterialRequestLine>(`${LINE_BASE}${lineId}/return/`, data, "POST", key);
    return mockReturnLine(lineId, data, key);
  },
};
