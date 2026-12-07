import { ApiError } from "./http";
import { masterRegistry, type MasterKey } from "../masters/registry";
import { masterSeed } from "../masters/seed";
import type {
  MasterListParams, MasterRecord, MasterUsage, MasterWriteData, UomConversion, UomConvertResult,
} from "../masters/types";
import { items } from "./salesMasterData";

// In-memory stand-in for /api/v1/<module>/masters/<key>/ (same rules, same error codes).
// Enabled with VITE_USE_MOCK_MASTERS=true.

const delay = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toISOString();
const stores = new Map<MasterKey, MasterRecord[]>();
let conversions: UomConversion[] = [];
let conversionSeq = 0;

function store(key: MasterKey): MasterRecord[] {
  let rows = stores.get(key);
  if (!rows) {
    rows = masterSeed[key].map((spec, index) => {
      const { code, name, default: isDefault, system, ...extra } = spec;
      return {
        id: index + 1, code, name, description: "", sort_order: index * 10, is_active: true,
        is_default: Boolean(isDefault), is_system: Boolean(system), usage_count: 0,
        created_at: now(), updated_at: now(), version: 1, ...extra,
      } as MasterRecord;
    });
    stores.set(key, rows);
    if (key === "uoms" && conversions.length === 0) {
      const id = (code: string) => rows!.find((r) => r.code === code)!.id;
      conversions = [mkConversion(id("TON"), id("KG"), "1000")];
    }
  }
  return rows;
}
function mkConversion(from: number, to: number, factor: string): UomConversion {
  const uoms = store("uoms");
  return {
    id: (conversionSeq += 1), from_uom: from, to_uom: to,
    from_code: uoms.find((u) => u.id === from)?.code ?? "", to_code: uoms.find((u) => u.id === to)?.code ?? "",
    factor, version: 1, created_at: now(), updated_at: now(),
  };
}

const usageFields: Partial<Record<MasterKey, string[]>> = {
  "item-types": ["itemTypeId"], "material-types": ["materialTypeId"], uoms: ["baseUomId", "salesUomId"],
};
function usageOf(key: MasterKey, id: number): MasterUsage {
  const fields = usageFields[key] ?? [];
  let used = items.filter((item) => fields.some((f) => (item as unknown as Record<string, unknown>)[f] === id)).length;
  const used_in = used ? [{ model: "sales.catalogitem", label: "items", count: used }] : [];
  if (key === "uoms") {
    const n = conversions.filter((c) => c.from_uom === id || c.to_uom === id).length;
    if (n) { used += n; used_in.push({ model: "catalog.uomconversion", label: "uom conversions", count: n }); }
  }
  return { total: used, used_in };
}
const withUsage = (key: MasterKey, row: MasterRecord): MasterRecord => ({ ...row, usage_count: usageOf(key, row.id).total });

const fail = (status: number, message: string, code: string, details?: unknown): never => {
  throw new ApiError(status, message, code, details);
};
const norm = (code: unknown) => String(code ?? "").trim().toUpperCase();
const find = (key: MasterKey, id: number) => store(key).find((r) => r.id === id) ?? fail(404, "Not found.", "not_found");
const conflict = () => fail(409, "This record was changed by someone else. Reload and try again.", "version_conflict");
function bump(row: MasterRecord) { row.version += 1; row.updated_at = now(); }

function validate(key: MasterKey, data: MasterWriteData, creating: boolean) {
  const errors: Record<string, string[]> = {};
  if (creating || "name" in data) if (!String(data.name ?? "").trim()) errors.name = ["Name is required."];
  if (creating || "code" in data) {
    const code = norm(data.code);
    if (!/^[A-Z0-9][A-Z0-9_.-]*$/.test(code)) errors.code = ["Use letters, digits, dash, underscore or dot; no spaces."];
  }
  for (const f of masterRegistry[key].extraFields) {
    const v = data[f.name];
    if (f.required && creating && (v === undefined || v === "")) errors[f.name] = ["This field is required."];
    if (f.type === "number" && v !== undefined && (!Number.isInteger(Number(v)) || Number(v) < (f.min ?? -Infinity) || Number(v) > (f.max ?? Infinity)))
      errors[f.name] = [`Enter a whole number from ${f.min ?? 0} to ${f.max ?? 100}.`];
    if (f.type === "color" && v !== undefined && !/^#[0-9A-Fa-f]{6}$/.test(String(v))) errors[f.name] = ["Use a hex colour like #1A2B3C."];
  }
  if (Object.keys(errors).length) fail(400, "Validation failed.", "validation_error", errors);
}
const dupCode = (code: string) =>
  fail(400, `Code "${code}" already exists.`, "duplicate_code", { code: [`Code "${code}" already exists.`] });

export const mastersMock = {
  async list(key: MasterKey, params: MasterListParams = {}): Promise<MasterRecord[]> {
    await delay();
    const text = params.search?.trim().toLowerCase();
    return store(key)
      .filter((r) => (params.isActive === undefined || r.is_active === params.isActive)
        && (!text || r.code.toLowerCase().includes(text) || r.name.toLowerCase().includes(text)))
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
      .map((r) => withUsage(key, r));
  },
  async get(key: MasterKey, id: number) { await delay(); return withUsage(key, find(key, id)); },
  async create(key: MasterKey, data: MasterWriteData) {
    await delay();
    validate(key, data, true);
    const rows = store(key);
    const code = norm(data.code);
    if (rows.some((r) => r.code === code)) dupCode(code);
    const spec: Record<string, unknown> = { ...data };
    delete spec.code; delete spec.version; delete spec.is_system;
    const wantsDefault = Boolean(spec.is_default) || !rows.some((r) => r.is_default);
    if (wantsDefault) rows.forEach((r) => { if (r.is_default) { r.is_default = false; bump(r); } });
    const row: MasterRecord = {
      description: "", is_active: true, usage_count: 0, ...masterRegistry[key].extraFields.reduce<Record<string, unknown>>((acc, f) => ({ ...acc, [f.name]: f.default ?? (f.type === "bool" ? false : "") }), {}),
      ...spec, id: Math.max(0, ...rows.map((r) => r.id)) + 1, code, name: String(data.name).trim(),
      sort_order: (Math.max(-10, ...rows.map((r) => r.sort_order)) + 10), is_default: wantsDefault,
      is_system: false, created_at: now(), updated_at: now(), version: 1,
    } as MasterRecord;
    if (wantsDefault) row.is_active = true;
    rows.push(row);
    return withUsage(key, row);
  },
  async update(key: MasterKey, id: number, data: MasterWriteData) {
    await delay();
    const row = find(key, id);
    if (data.version === undefined) fail(400, "version is required.", "validation_error", { version: ["This field is required."] });
    if (Number(data.version) !== row.version) conflict();
    validate(key, data, false);
    const blocked = new Set(["is_active", "is_default", "sort_order", "is_system", "version", "id", "usage_count"]);
    const protectedFields = ["code", ...(masterRegistry[key].protectedFields ?? [])];
    const next: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(data)) {
      if (blocked.has(field)) continue;
      const v = field === "code" ? norm(value) : value;
      if (protectedFields.includes(field) && v !== row[field]) {
        if (row.is_system) fail(409, `The ${field} of a system record cannot be changed.`, "system_record", { [field]: ["System record."] });
        if (field === "code") {
          if (store(key).some((r) => r.id !== id && r.code === v)) dupCode(String(v));
          const used = usageOf(key, id).total;
          if (used) fail(409, `Code is locked: used in ${used} record(s).`, "in_use", { code: ["Code is locked once used."] });
        }
      }
      next[field] = typeof v === "string" && field === "name" ? v.trim() : v;
    }
    Object.assign(row, next);
    bump(row);
    return withUsage(key, row);
  },
  async setActive(key: MasterKey, id: number, active: boolean, version?: number) {
    await delay();
    const row = find(key, id);
    if (version !== undefined && version !== row.version) conflict();
    if (row.is_active !== active) {
      if (!active && row.is_system) fail(409, "System records cannot be changed this way.", "system_record");
      if (!active && row.is_default) fail(409, "Choose another default before deactivating this one.", "default_required");
      row.is_active = active;
      bump(row);
    }
    return withUsage(key, row);
  },
  async setDefault(key: MasterKey, id: number, version?: number) {
    await delay();
    const row = find(key, id);
    if (version !== undefined && version !== row.version) conflict();
    if (!row.is_active) fail(409, "An inactive record cannot be the default.", "inactive_default");
    if (!row.is_default) {
      store(key).forEach((r) => { if (r.is_default) { r.is_default = false; bump(r); } });
      row.is_default = true;
      bump(row);
    }
    return withUsage(key, row);
  },
  async reorder(key: MasterKey, ids: number[]) {
    await delay(120);
    const rows = store(key);
    if (new Set(ids).size !== ids.length || ids.some((id) => !rows.some((r) => r.id === id)))
      fail(400, "Unknown or repeated ids.", "validation_error");
    ids.forEach((id, position) => {
      const row = rows.find((r) => r.id === id)!;
      if (row.sort_order !== position * 10) { row.sort_order = position * 10; bump(row); }
    });
    return mastersMock.list(key);
  },
  async usage(key: MasterKey, id: number) { await delay(100); find(key, id); return usageOf(key, id); },
  async remove(key: MasterKey, id: number, version?: number) {
    await delay();
    const rows = store(key);
    const row = find(key, id);
    if (version !== undefined && version !== row.version) conflict();
    if (row.is_system) fail(409, "System records cannot be changed this way.", "system_record");
    if (row.is_default) fail(409, "Choose another default before deleting this one.", "default_required");
    const usage = usageOf(key, id);
    if (usage.total) fail(409, `In use by ${usage.total} record(s); deactivate it instead.`, "in_use", usage);
    rows.splice(rows.indexOf(row), 1);
  },

  async listConversions(): Promise<UomConversion[]> { store("uoms"); await delay(); return [...conversions]; },
  async saveConversion(data: { from_uom: number; to_uom: number; factor: string }, id?: number, version?: number) {
    await delay();
    const uoms = store("uoms");
    const a = uoms.find((u) => u.id === Number(data.from_uom));
    const b = uoms.find((u) => u.id === Number(data.to_uom));
    const errors: Record<string, string[]> = {};
    if (!a) errors.from_uom = ["Pick a unit."];
    if (!b) errors.to_uom = ["Pick a unit."];
    if (a && b && a.id === b.id) errors.to_uom = ["Pick two different units."];
    else if (a && b && a.category !== b.category) errors.to_uom = ["Units must be in the same category."];
    if (!(Number(data.factor) > 0)) errors.factor = ["Enter a number greater than 0."];
    if (Object.keys(errors).length) fail(400, "Validation failed.", "validation_error", errors);
    if (conversions.some((c) => c.id !== id && ((c.from_uom === a!.id && c.to_uom === b!.id) || (c.from_uom === b!.id && c.to_uom === a!.id))))
      fail(400, "A conversion between these two units already exists.", "duplicate_pair", { to_uom: ["A conversion between these two units already exists."] });
    if (id === undefined) {
      const created = mkConversion(a!.id, b!.id, String(data.factor));
      conversions.push(created);
      return created;
    }
    const row = conversions.find((c) => c.id === id) ?? fail(404, "Not found.", "not_found");
    if (version !== row.version) conflict();
    Object.assign(row, mkConversion(a!.id, b!.id, String(data.factor)), { id, version: row.version + 1, created_at: row.created_at });
    return row;
  },
  async deleteConversion(id: number) { await delay(); conversions = conversions.filter((c) => c.id !== id); },
  async convert(from: string | number, to: string | number, qty: string): Promise<UomConvertResult> {
    await delay(120);
    const uoms = store("uoms");
    const pick = (ref: string | number) => uoms.find((u) => String(u.id) === String(ref) || u.code === norm(ref));
    const a = pick(from), b = pick(to);
    if (!a || !b) fail(400, "Unknown unit.", "validation_error");
    const n = Number(qty);
    if (!qty.trim() || Number.isNaN(n)) fail(400, "qty must be a number.", "validation_error", { qty: ["Enter a number."] });
    let result = n;
    if (a!.id !== b!.id) {
      const conv = conversions.find((c) => (c.from_uom === a!.id && c.to_uom === b!.id) || (c.from_uom === b!.id && c.to_uom === a!.id));
      if (!conv) fail(404, `No conversion between ${a!.code} and ${b!.code}.`, "no_conversion");
      result = conv!.from_uom === a!.id ? n * Number(conv!.factor) : n / Number(conv!.factor);
    }
    return { from: a!.code, to: b!.code, qty: String(n), result: result.toFixed(6), rounded: result.toFixed(Number(b!.decimals ?? 2)) };
  },
};
