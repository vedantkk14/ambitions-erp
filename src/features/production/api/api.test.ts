import { describe, expect, it } from "vitest";
import { productionApi } from ".";
import { attainment, goodKg } from "../lib/production";

// Mock auth reads localStorage; default role is admin (all permissions).
describe("production mock API", () => {
  it("keeps the header pill and the work-order list in step", async () => {
    const [floor, wos] = await Promise.all([productionApi.floor(), productionApi.workOrders({ tab: "inprogress" })]);
    expect(floor.floor).toBe(wos.counts.inprogress);
    expect(floor.onTrack + floor.behind).toBe(floor.floor);
    const atRisk = await productionApi.workOrders({ tab: "atrisk" });
    expect(atRisk.count).toBe(floor.behind);
  });
  it("returns consistent KPIs and series", async () => {
    const f = { range: "week" as const, shift: "all" as const };
    const [k, s] = await Promise.all([productionApi.kpis(f), productionApi.series(f)]);
    const produced = s.buckets.reduce((sum, b) => sum + (b.producedKg ?? 0), 0);
    expect(Math.abs(produced - goodKg(k.current))).toBeLessThan(s.buckets.length + 1);
    expect(k.machinesTotal).toBe(11);
    const a = attainment(goodKg(k.current), k.current.plannedKg);
    if (k.closed === null) expect(a).not.toBeNull();
  });
  it("filters by family and line", async () => {
    const m = await productionApi.machines({ family: "chainlink" });
    expect(m.results.map((x) => x.id)).toEqual(["CL-1", "CL-2", "CL-3"]);
    const one = await productionApi.machine("CL-1");
    expect(one.timeline.length).toBeGreaterThan(0);
  });
  it("groups losses top 5 + other", async () => {
    const l = await productionApi.losses({ range: "month", shift: "all" });
    expect(l.downtime.length).toBeLessThanOrEqual(6);
    expect(l.scrap.length).toBeLessThanOrEqual(6);
  });
});
