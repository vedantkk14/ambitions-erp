import { describe, expect, it } from "vitest";
import { mastersMock as api } from "./mastersMock";

const code = (promise: Promise<unknown>) => promise.then(() => "ok", (e: { code?: string }) => e.code);

describe("masters mock", () => {
  it("rejects duplicate codes case-insensitively and normalises codes", async () => {
    expect(await code(api.create("job-types", { code: "chain_link", name: "Dup" }))).toBe("duplicate_code");
    const made = await api.create("job-types", { code: " fresh ", name: "Fresh" });
    expect(made.code).toBe("FRESH");
    expect(made.is_default).toBe(false);
  });

  it("keeps exactly one default", async () => {
    const rows = await api.list("material-types");
    const other = rows.find((r) => !r.is_default)!;
    await api.setDefault("material-types", other.id);
    expect((await api.list("material-types")).filter((r) => r.is_default)).toHaveLength(1);
  });

  it("protects system records but allows renaming", async () => {
    const won = (await api.list("enquiry-statuses")).find((r) => r.code === "WON")!;
    expect(await code(api.remove("enquiry-statuses", won.id))).toBe("system_record");
    expect(await code(api.setActive("enquiry-statuses", won.id, false))).toBe("system_record");
    expect(await code(api.update("enquiry-statuses", won.id, { stage: "open", version: won.version }))).toBe("system_record");
    const renamed = await api.update("enquiry-statuses", won.id, { name: "Won!", version: won.version });
    expect(renamed.name).toBe("Won!");
  });

  it("detects version conflicts", async () => {
    const row = (await api.list("enquiry-sectors"))[1];
    await api.update("enquiry-sectors", row.id, { name: "A", version: row.version });
    expect(await code(api.update("enquiry-sectors", row.id, { name: "B", version: row.version }))).toBe("version_conflict");
  });

  it("converts UOMs directly and inversely, and enforces pair rules", async () => {
    expect((await api.convert("TON", "KG", "2.5")).result).toBe("2500.000000");
    expect(Number((await api.convert("KG", "TON", "500")).result)).toBeCloseTo(0.5);
    expect(await code(api.convert("KG", "M", "1"))).toBe("no_conversion");
    const uoms = await api.list("uoms");
    const id = (c: string) => uoms.find((u) => u.code === c)!.id;
    expect(await code(api.saveConversion({ from_uom: id("KG"), to_uom: id("TON"), factor: "0.001" }))).toBe("duplicate_pair");
    expect(await code(api.saveConversion({ from_uom: id("KG"), to_uom: id("M"), factor: "1" }))).toBe("validation_error");
  });

  it("blocks delete and code change when used", async () => {
    const service = (await api.list("item-types")).find((r) => r.code === "SERVICE")!;
    expect(service.usage_count).toBeGreaterThan(0);
    expect(await code(api.update("item-types", service.id, { code: "SVC", version: service.version }))).toBe("in_use");
    expect(await code(api.remove("item-types", service.id))).toBe("in_use");
  });
});
