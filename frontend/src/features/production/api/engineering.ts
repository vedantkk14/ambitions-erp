import { apiRequest, ApiError } from "../../../shared/auth/api";
import { useMockMasters } from "../../../api/masters";
import type { Paginated } from "../../../api/http";
import type {
  MachineLog,
  ProductionEntity,
  ProductionRecord,
  ProductionRequirement,
} from "../types";

export const useMockProduction = useMockMasters;
const documents = new Set<ProductionEntity>([
  "boms",
  "bom-lines",
  "routings",
  "routing-operations",
]);
const base = (entity: ProductionEntity) =>
  `/api/v1/production/${documents.has(entity) ? "" : "masters/"}${entity}/`;
const mock = new Map<ProductionEntity, ProductionRecord[]>();
const replays = new Map<string, unknown>();
const rows = (entity: ProductionEntity) => {
  if (!mock.has(entity)) mock.set(entity, []);
  return mock.get(entity)!;
};
const clone = <T>(value: T): T => structuredClone(value);
const seedNowIso = () => new Date().toISOString();

/** Demo masters so every page has something real to show without the backend. */
function seedMockMasters() {
  if (mock.size) return;
  const at = seedNowIso();
  const common = { version: 1, is_active: true, created_at: at, updated_at: at };
  mock.set("work-centres", [
    { ...common, id: 1, code: "CL", name: "Chain Link Weaving" },
    { ...common, id: 2, code: "WM", name: "Welded Mesh" },
    { ...common, id: 3, code: "GAB", name: "Gabion Assembly" },
  ]);
  mock.set("machines", [
    { ...common, id: 1, code: "CL-01", name: "Chain Link Weaving 1", work_centre: 1, machine_type: "WEAVING", status: "AVAILABLE" },
    { ...common, id: 2, code: "WM-01", name: "Welded Mesh 1", work_centre: 2, machine_type: "WELDING", status: "AVAILABLE" },
    { ...common, id: 3, code: "GAB-01", name: "Gabion Assembly 1", work_centre: 3, machine_type: "FABRICATION", status: "AVAILABLE" },
  ]);
  mock.set("shifts", [
    { ...common, id: 1, code: "A", name: "Shift A", start_time: "06:00:00", end_time: "14:00:00", break_minutes: 30 },
  ]);
  mock.set("operators", [
    { ...common, id: 1, employee_code: "PRD-001", full_name: "Demo Operator 01", primary_work_centre: 1, shift: 1, skills: [1] },
    { ...common, id: 2, employee_code: "PRD-002", full_name: "Demo Operator 02", primary_work_centre: 2, shift: 1, skills: [2] },
    { ...common, id: 3, employee_code: "PRD-003", full_name: "Demo Operator 03", primary_work_centre: 3, shift: 1, skills: [3] },
  ]);
  mock.set(
    "reason-codes",
    (["DOWNTIME", "HOLD", "REJECTION", "SCRAP", "REWORK"] as const).map((category, index) => ({
      ...common,
      id: index + 1,
      category,
      code: "OTHER",
      name: `Other ${category.toLowerCase()}`,
      requires_note: true,
    })),
  );
}
if (useMockProduction) seedMockMasters();

async function request<T>(
  path: string,
  body?: unknown,
  method?: string,
  key?: string,
) {
  return apiRequest<T>(
    path,
    body,
    method,
    undefined,
    key ? { "Idempotency-Key": key } : undefined,
  );
}
export const engineeringApi = {
  async list(
    entity: ProductionEntity,
    query: Record<string, string | number> = {},
  ): Promise<ProductionRecord[]> {
    if (useMockProduction)
      return clone(
        rows(entity).filter((row) =>
          Object.entries(query).every(
            ([key, value]) => String(row[key]) === String(value),
          ),
        ),
      );
    const result: ProductionRecord[] = [];
    for (let page = 1; ; page++) {
      const params = new URLSearchParams({
        is_active: "all",
        page_size: "200",
        page: String(page),
        ...Object.fromEntries(
          Object.entries(query).map(([k, v]) => [k, String(v)]),
        ),
      });
      const data = await request<Paginated<ProductionRecord>>(
        `${base(entity)}?${params}`,
      );
      result.push(...data.results);
      if (!data.next) return result;
    }
  },
  async save(
    entity: ProductionEntity,
    data: Record<string, unknown>,
    record: ProductionRecord | null,
    key: string,
  ): Promise<ProductionRecord> {
    if (!useMockProduction)
      return request(
        `${base(entity)}${record ? `${record.id}/` : ""}`,
        data,
        record ? "PATCH" : "POST",
        key,
      );
    const scope = `${entity}/${record?.id ?? "new"}/${key}`;
    if (replays.has(scope))
      return clone(replays.get(scope) as ProductionRecord);
    const all = rows(entity);
    let row = record ? all.find((r) => r.id === record.id) : undefined;
    if (row && row.version !== data.version)
      throw new ApiError(
        409,
        "Changed by someone else. Reload and try again.",
        "version_conflict",
      );
    if (
      row?.status &&
      ["boms", "routings"].includes(entity) &&
      row.status !== "DRAFT"
    )
      throw new ApiError(
        409,
        "Only DRAFT documents are editable.",
        "invalid_transition",
      );
    if (row)
      Object.assign(row, clone(data), {
        version: row.version + 1,
        updated_at: new Date().toISOString(),
      });
    else {
      row = {
        ...clone(data),
        id: Math.max(0, ...all.map((r) => r.id)) + 1,
        version: 1,
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      if (["boms", "routings"].includes(entity))
        Object.assign(row, {
          status: "DRAFT",
          revision:
            Math.max(
              0,
              ...all
                .filter((r) => r.item === row!.item)
                .map((r) => r.revision ?? 0),
            ) + 1,
        });
      if (entity === "machines") row.status = "AVAILABLE";
      all.push(row);
    }
    replays.set(scope, clone(row));
    return clone(row);
  },
  async action(
    entity: ProductionEntity,
    record: ProductionRecord,
    action: string,
    data: Record<string, unknown>,
    key: string,
  ): Promise<ProductionRecord> {
    if (!useMockProduction)
      return request(
        `${base(entity)}${record.id}/${action}/`,
        { version: record.version, ...data },
        "POST",
        key,
      );
    const scope = `${entity}/${record.id}/${action}/${key}`;
    if (replays.has(scope))
      return clone(replays.get(scope) as ProductionRecord);
    const row = rows(entity).find((r) => r.id === record.id);
    if (!row) throw new ApiError(404, "Record not found.");
    if (row.version !== record.version)
      throw new ApiError(409, "Changed by someone else.", "version_conflict");
    if (action === "copy") {
      const copy = await engineeringApi.save(
        entity,
        { ...row, status: "DRAFT" },
        null,
        key,
      );
      const childEntity =
        entity === "boms" ? "bom-lines" : "routing-operations";
      const parentKey = entity === "boms" ? "bom" : "routing";
      for (const child of rows(childEntity).filter(
        (r) => r[parentKey] === row.id,
      ))
        await engineeringApi.save(
          childEntity,
          { ...child, [parentKey]: copy.id },
          null,
          crypto.randomUUID(),
        );
      replays.set(scope, copy);
      return copy;
    }
    if (["boms", "routings"].includes(entity) && action !== "restore") {
      if (row.status !== "DRAFT")
        throw new ApiError(
          409,
          "Only DRAFT documents can activate.",
          "invalid_transition",
        );
      for (const other of rows(entity))
        if (other.item === row.item && other.status === "ACTIVE") {
          other.status = "ARCHIVED";
          other.version++;
        }
      row.status = "ACTIVE";
    } else if (action === "change-status") row.status = String(data.to);
    else row.is_active = action === "activate" || action === "restore";
    row.version++;
    replays.set(scope, clone(row));
    return clone(row);
  },
  async timeline(id: number): Promise<MachineLog[]> {
    if (useMockProduction) return [];
    return (
      await request<Paginated<MachineLog>>(`${base("machines")}${id}/timeline/`)
    ).results;
  },
  async explode(
    record: ProductionRecord,
    data: Record<string, unknown>,
  ): Promise<ProductionRequirement[]> {
    if (useMockProduction)
      throw new ApiError(
        503,
        "Explosion preview requires the production backend.",
        "integration_unavailable",
      );
    return request(
      `${base("boms")}${record.id}/explode/`,
      data,
      "POST",
      crypto.randomUUID(),
    );
  },
  async whereUsed(id: number): Promise<ProductionRecord[]> {
    if (useMockProduction)
      return clone(
        rows("bom-lines").filter(
          (r) => r.component === rows("boms").find((b) => b.id === id)?.item,
        ),
      );
    return (
      await request<Paginated<ProductionRecord>>(
        `${base("boms")}${id}/where-used/`,
      )
    ).results;
  },
};
