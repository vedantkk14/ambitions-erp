import { http, type Paginated } from "./http";
import { mastersMock } from "./mastersMock";
import { masterRegistry, type MasterKey } from "../masters/registry";
import type {
  MasterListParams, MasterRecord, MasterUsage, MasterWriteData, UomConversion, UomConvertResult,
} from "../masters/types";

export const useMockMasters = import.meta.env.VITE_USE_MOCK_MASTERS === "true";

const base = (key: MasterKey) => `/api/v1/${masterRegistry[key].module}/masters/${key}/`;
const CONVERSIONS = "/api/v1/catalog/masters/uom-conversions/";

/** Follows `next` links so callers always get every row (masters are small). */
async function all<T>(path: string, query: Record<string, string | number | undefined>): Promise<T[]> {
  const out: T[] = [];
  let page = 1;
  for (;;) {
    const data = await http<Paginated<T>>(path, { query: { ...query, page_size: 200, page } });
    out.push(...data.results);
    if (!data.next) return out;
    page += 1;
  }
}

export const masterApi = {
  list: (key: MasterKey, params: MasterListParams = {}): Promise<MasterRecord[]> =>
    useMockMasters
      ? mastersMock.list(key, params)
      : all<MasterRecord>(base(key), {
          search: params.search?.trim() || undefined,
          is_active: params.isActive === undefined ? undefined : String(params.isActive),
        }),
  get: (key: MasterKey, id: number): Promise<MasterRecord> =>
    useMockMasters ? mastersMock.get(key, id) : http(`${base(key)}${id}/`),
  create: (key: MasterKey, data: MasterWriteData): Promise<MasterRecord> =>
    useMockMasters ? mastersMock.create(key, data) : http(base(key), { method: "POST", body: data }),
  update: (key: MasterKey, id: number, data: MasterWriteData): Promise<MasterRecord> =>
    useMockMasters ? mastersMock.update(key, id, data) : http(`${base(key)}${id}/`, { method: "PATCH", body: data }),
  activate: (key: MasterKey, id: number, version?: number): Promise<MasterRecord> =>
    useMockMasters ? mastersMock.setActive(key, id, true, version) : http(`${base(key)}${id}/activate/`, { method: "POST", body: { version } }),
  deactivate: (key: MasterKey, id: number, version?: number): Promise<MasterRecord> =>
    useMockMasters ? mastersMock.setActive(key, id, false, version) : http(`${base(key)}${id}/deactivate/`, { method: "POST", body: { version } }),
  setDefault: (key: MasterKey, id: number, version?: number): Promise<MasterRecord> =>
    useMockMasters ? mastersMock.setDefault(key, id, version) : http(`${base(key)}${id}/set-default/`, { method: "POST", body: { version } }),
  reorder: (key: MasterKey, ids: number[]): Promise<MasterRecord[]> =>
    useMockMasters ? mastersMock.reorder(key, ids) : http(`${base(key)}reorder/`, { method: "POST", body: { ids } }),
  usage: (key: MasterKey, id: number): Promise<MasterUsage> =>
    useMockMasters ? mastersMock.usage(key, id) : http(`${base(key)}${id}/usage/`),
  remove: (key: MasterKey, id: number, version?: number): Promise<void> =>
    useMockMasters ? mastersMock.remove(key, id, version) : http(`${base(key)}${id}/`, { method: "DELETE", query: { version } }),

  listConversions: (): Promise<UomConversion[]> =>
    useMockMasters ? mastersMock.listConversions() : all<UomConversion>(CONVERSIONS, {}),
  createConversion: (data: { from_uom: number; to_uom: number; factor: string }): Promise<UomConversion> =>
    useMockMasters ? mastersMock.saveConversion(data) : http(CONVERSIONS, { method: "POST", body: data }),
  updateConversion: (id: number, data: { from_uom: number; to_uom: number; factor: string; version: number }): Promise<UomConversion> =>
    useMockMasters ? mastersMock.saveConversion(data, id, data.version) : http(`${CONVERSIONS}${id}/`, { method: "PATCH", body: data }),
  deleteConversion: (id: number): Promise<void> =>
    useMockMasters ? mastersMock.deleteConversion(id) : http(`${CONVERSIONS}${id}/`, { method: "DELETE" }),
};

export const convertUom = (from: string | number, to: string | number, qty: string): Promise<UomConvertResult> =>
  useMockMasters
    ? mastersMock.convert(from, to, qty)
    : http("/api/v1/catalog/masters/uoms/convert/", { query: { from, to, qty } });
