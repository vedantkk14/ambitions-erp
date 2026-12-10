/** Reservations, shortages and the TEMP material requests: `/api/v1/inventory/…`. */
import { apiRequest } from "../../../shared/auth/api";
import type { ListParams } from "../../procurement/api/http";
import type { Paginated } from "../../procurement/types";
import type { LineCheck, LockStatus, MaterialRequest, MaterialStatus, MrStatus, Shortage, ShortageStatus, StockLock } from "../types";

export type LockRow = StockLock & { remaining: number; orphan: boolean; sku: string; name: string; uom: string; mrNumber: string };
export type MrView = MaterialRequest & { material: MrStatus; lineItems: Record<string, { sku: string; name: string; uom: string }> };
export type PreviewLine = LineCheck & { sku: string; name: string; uom: string };
export interface ShortageGroup {
  itemId: string; sku: string; name: string; uom: string; qty: number; requiredBy: string; mrCount: number;
  lines: (Shortage & { mrNumber: string; prNumber?: string })[];
}

const BASE = "/api/v1/inventory/";
const get = <T,>(path: string) => apiRequest<T>(`${BASE}${path}`);
const post = <T,>(path: string, body: unknown = {}) => apiRequest<T>(`${BASE}${path}`, body);
const query = (params: ListParams) => {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") q.set(key, String(value));
  const text = q.toString();
  return text ? `?${text}` : "";
};

const LOCK: Record<string, LockStatus> = { ACTIVE: "Active", PARTIALLY_ISSUED: "Partially issued", ISSUED: "Issued", RELEASED: "Released" };
const lockCode = (label: unknown) => Object.keys(LOCK).find((code) => LOCK[code] === label);
const MATERIAL: Record<string, MaterialStatus> = { PENDING: "Pending", PARTIALLY_READY: "Partially ready", MATERIAL_READY: "Material ready" };
const SHORTAGE: Record<string, ShortageStatus> = { PENDING_PURCHASE: "Pending purchase", IN_PR: "In PR", ORDERED: "Ordered", RECEIVED: "Received", CANCELLED: "Cancelled" };
const REQUEST = { OPEN: "Open", CANCELLED: "Cancelled", CLOSED: "Closed" } as const;

interface ReservationDto {
  ref: string; item_id: string; sku: string; name: string; uom: string;
  lines: { location: string; batch: string }[];
  qty_reserved: number; qty_issued: number; qty_released: number; remaining: number; status: string;
  source_id: string; source_line_id: string; production_ref: string; orphan: boolean;
  created_at: string; created_by: string; released_reason: string; released_at: string | null; released_by: string;
}
const joined = (values: string[]) => [...new Set(values.filter(Boolean))].join(", ");
const toLock = (d: ReservationDto): LockRow => ({
  id: d.ref, number: d.ref, itemId: d.item_id, sku: d.sku, name: d.name, uom: d.uom,
  location: joined(d.lines.map((l) => l.location)), batch: joined(d.lines.map((l) => l.batch)),
  qty: d.qty_reserved, qtyIssued: d.qty_issued, qtyReleased: d.qty_released, remaining: d.remaining,
  status: LOCK[d.status], mrId: d.source_id, mrNumber: d.source_id, mrLineId: d.source_line_id,
  productionRequestId: d.production_ref, orphan: d.orphan, createdAt: d.created_at, createdBy: d.created_by,
  reason: d.released_reason || undefined, releasedAt: d.released_at ?? undefined, releasedBy: d.released_by || undefined,
});

interface OverviewDto { status_counts: Record<string, number>; active: number; value: number | null; partially_ready: number; orphans: number }

export interface SalesReservationRow { orderId: string; lineId: string; location: string; batch: string; sku: string; name: string; qty: number; uom: string }

export const locksApi = {
  // No backend endpoint for sales reservations yet (real inventory module doesn't expose one); keep the UI's empty state until it does.
  sales: async (_itemId?: string): Promise<SalesReservationRow[]> => [],
  list: async (params: ListParams = {}): Promise<Paginated<LockRow>> => {
    const result = await get<Paginated<ReservationDto>>(`reservations/${query({ ...params, status: lockCode(params.status) })}`);
    return { ...result, results: result.results.map(toLock) };
  },
  counts: async (params: ListParams = {}) => {
    const { status_counts } = await get<OverviewDto>(`reservations/overview/${query({ ...params, status: undefined })}`);
    return Object.fromEntries(Object.entries(status_counts).map(([code, n]) => [LOCK[code] ?? code, n]));
  },
  summary: async () => {
    const d = await get<OverviewDto>("reservations/overview/");
    return { active: d.active, valueFils: d.value, partial: d.partially_ready, orphans: d.orphans };
  },
  forItem: async (itemId: string) =>
    (await get<Paginated<ReservationDto>>(`reservations/${query({ item: itemId, page_size: 200 })}`)).results.map(toLock),
  release: (refs: string[], qty: number | undefined, reason: string) => post<unknown>("reservations/release/", { refs, qty, reason }),
};

interface MaterialDto {
  status: string;
  lines: { line_ref: string; item_ref: string; required: number; reserved: number; issued: number; shortage: number }[];
}
interface RequestDto {
  number: string; status: keyof typeof REQUEST; production_ref: string; demand_type: "MTO" | "MTS"; demand_ref: string;
  required_by: string; priority: MaterialRequest["priority"];
  lines: { line_ref: string; item_ref: string; qty: number; uom: string; sku: string; name: string; base_uom: string }[];
  material: MaterialDto;
}
const toMaterial = (d: MaterialDto): MrStatus => ({
  status: MATERIAL[d.status],
  lines: d.lines.map((l) => ({ mrLineId: l.line_ref, itemId: l.item_ref, required: l.required, locked: l.reserved, issued: l.issued, shortage: l.shortage })),
});
const toRequest = (d: RequestDto): MrView => ({
  id: d.number, number: d.number, status: REQUEST[d.status], productionRequestId: d.production_ref,
  source: { type: d.demand_type, ref: d.demand_ref }, requiredBy: d.required_by, priority: d.priority,
  lines: d.lines.map((l) => ({ id: l.line_ref, itemId: l.item_ref, qty: l.qty, uom: l.uom })),
  lineItems: Object.fromEntries(d.lines.map((l) => [l.line_ref, { sku: l.sku, name: l.name, uom: l.base_uom }])),
  material: toMaterial(d.material),
});

interface CheckDto {
  line_ref: string; item_ref: string; sku: string; name: string; uom: string; required: number;
  already_reserved: number; available: number; to_reserve: number; shortage: number;
}
const request = (number: string, action: string) => `temp-mrs/${encodeURIComponent(number)}/${action}/`;

/** TEMP: replaced by Production's material requests. */
export const mrApi = {
  list: async () => (await get<RequestDto[]>("temp-mrs/")).map(toRequest),
  preview: async (number: string): Promise<PreviewLine[]> =>
    (await get<CheckDto[]>(request(number, "check"))).map((l) => ({
      mrLineId: l.line_ref, itemId: l.item_ref, sku: l.sku, name: l.name, uom: l.uom, required: l.required,
      alreadyLocked: l.already_reserved, available: l.available, toLock: l.to_reserve, shortage: l.shortage,
    })),
  process: async (number: string) => {
    const d = await post<{ status: string; warnings: string[] }>(request(number, "process"));
    return { status: MATERIAL[d.status], warnings: d.warnings };
  },
  cancel: (number: string) => post<{ warnings: string[] }>(request(number, "cancel")),
};

interface ShortageDto {
  id: string; item_id: string; sku: string; name: string; uom: Shortage["uom"]; qty: number; source_id: string;
  source_line_id: string; required_by: string; priority: Shortage["priority"]; demand_type: "MTO" | "MTS";
  demand_ref: string; status: string; pr_line_ref: string;
}
interface GroupDto {
  item_id: string; sku: string; name: string; uom: string; qty: number; required_by: string; request_count: number;
  lines: ShortageDto[];
}

export const shortagesApi = {
  grouped: async (): Promise<ShortageGroup[]> =>
    (await get<Paginated<GroupDto>>("shortages/?group=item&page_size=1000")).results.map((g) => ({
      itemId: g.item_id, sku: g.sku, name: g.name, uom: g.uom, qty: g.qty, requiredBy: g.required_by, mrCount: g.request_count,
      lines: g.lines.map((s) => ({
        id: s.id, itemId: s.item_id, qty: s.qty, uom: s.uom, mrId: s.source_id, mrNumber: s.source_id, mrLineId: s.source_line_id,
        requiredBy: s.required_by, priority: s.priority, source: { type: s.demand_type, ref: s.demand_ref }, status: SHORTAGE[s.status], prNumber: s.pr_line_ref.split("/")[0] || undefined,
      })),
    })),
};
