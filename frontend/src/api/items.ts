import { ApiError, http, type Paginated } from "./http";
import { useMockMasters } from "./masters";
import { items as mockItems } from "./salesMasterData";

/** Item Master: /api/v1/catalog/items/. */
export interface ItemRecord {
  id: number;
  ref: string;
  code: string;
  name: string;
  specification: string;
  item_type: number;
  material_type: number | null;
  base_uom: number;
  sales_uom: number;
  storage_condition: number | null;
  /** Decimal strings, AED. */
  unit_price: string;
  unit_cost: string;
  is_active: boolean;
  version: number;
}
export type ItemInput = Omit<ItemRecord, "id" | "ref" | "is_active" | "version"> & { version?: number };

const BASE = "/api/v1/catalog/items/";

// Small in-memory stand-in so the page still works with VITE_USE_MOCK_MASTERS=true.
let mockRows: ItemRecord[] | null = null;
function rows(): ItemRecord[] {
  mockRows ??= mockItems.map((item, index) => ({
    id: index + 1, ref: item.id, code: item.code, name: item.name, specification: item.specification,
    item_type: item.itemTypeId!, material_type: item.materialTypeId ?? null, base_uom: item.baseUomId!,
    sales_uom: item.salesUomId!, storage_condition: item.storageConditionId ?? null,
    unit_price: String(item.unitPrice), unit_cost: String(item.unitCost), is_active: true, version: 1,
  }));
  return mockRows;
}
/** Keeps the mock sales item picker in step with the mock Item Master. */
function publish(row: ItemRecord) {
  const next = {
    id: row.ref, code: row.code, name: row.name, specification: row.specification, uom: "", itemTypeId: row.item_type,
    materialTypeId: row.material_type, baseUomId: row.base_uom, salesUomId: row.sales_uom,
    storageConditionId: row.storage_condition, unitPrice: Number(row.unit_price), unitCost: Number(row.unit_cost),
  };
  const index = mockItems.findIndex((i) => i.id === row.ref);
  if (!row.is_active) { if (index >= 0) mockItems.splice(index, 1); return; }
  if (index >= 0) mockItems[index] = { ...next, uom: mockItems[index].uom };
  else mockItems.push(next);
}
function mockSave(data: ItemInput, id?: number): ItemRecord {
  const all = rows();
  const code = data.code.trim().toUpperCase();
  if (all.some((r) => r.id !== id && r.code === code))
    throw new ApiError(400, `Item code "${code}" already exists.`, "duplicate_code", { code: [`Item code "${code}" already exists.`] });
  let row = all.find((r) => r.id === id);
  if (row) {
    if (row.version !== data.version) throw new ApiError(409, "Changed by someone else.", "version_conflict");
    Object.assign(row, data, { code, version: row.version + 1 });
  } else {
    row = { ...data, code, id: Math.max(0, ...all.map((r) => r.id)) + 1, ref: `i-${code.toLowerCase()}`, is_active: true, version: 1 };
    all.push(row);
  }
  publish(row);
  return { ...row };
}

export const itemApi = {
  async list(): Promise<ItemRecord[]> {
    if (useMockMasters) return rows().map((r) => ({ ...r }));
    const out: ItemRecord[] = [];
    for (let page = 1; ; page += 1) {
      const data = await http<Paginated<ItemRecord>>(BASE, { query: { page, page_size: 200 } });
      out.push(...data.results);
      if (!data.next) return out;
    }
  },
  async create(data: ItemInput): Promise<ItemRecord> {
    return useMockMasters ? mockSave(data) : http(BASE, { method: "POST", body: data });
  },
  async update(id: number, data: ItemInput): Promise<ItemRecord> {
    return useMockMasters ? mockSave(data, id) : http(`${BASE}${id}/`, { method: "PATCH", body: data });
  },
  async setActive(id: number, active: boolean): Promise<void> {
    if (!useMockMasters) return http(`${BASE}${id}/${active ? "activate" : "deactivate"}/`, { method: "POST" });
    const row = rows().find((r) => r.id === id)!;
    row.is_active = active;
    row.version += 1;
    publish(row);
  },
  async remove(id: number): Promise<void> {
    if (!useMockMasters) return http(`${BASE}${id}/`, { method: "DELETE" });
    const row = rows().find((r) => r.id === id)!;
    publish({ ...row, is_active: false });
    mockRows = rows().filter((r) => r.id !== id);
  },
};
