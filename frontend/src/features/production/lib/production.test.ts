import { describe, expect, it } from "vitest";
import {
  attainment, businessDay, dayStart, dubaiMs, fmtDuration, fmtKg, fmtPct, HOUR, isClosedDay, oee, onTimePct, pareto, resolveRange,
  riskOf, safeDiv, scrapPct, shiftOf,
} from "./production";

describe("time (Asia/Dubai)", () => {
  it("counts a night shift crossing midnight toward its start date", () => {
    expect(businessDay(dubaiMs(2026, 11, 6, 2))).toBe("2026-12-05");
    expect(businessDay(dubaiMs(2026, 11, 6, 7))).toBe("2026-12-06");
    expect(shiftOf(dubaiMs(2026, 11, 6, 2))).toBe("night");
    expect(shiftOf(dubaiMs(2026, 11, 6, 18, 59))).toBe("day");
  });
  it("closes on Fridays", () => {
    expect(isClosedDay("2026-12-04")).toBe(true);
    expect(isClosedDay("2026-12-05")).toBe(false);
  });
  it("resolves ranges with a comparable previous period", () => {
    const now = dubaiMs(2026, 11, 5, 10);
    const today = resolveRange({ range: "today" }, now);
    expect(today.from).toBe(dayStart("2026-12-05"));
    expect(today.to).toBe(now);
    expect(today.granularity).toBe("hour");
    expect(today.prevTo - today.prevFrom).toBe(today.to - today.from);
    const week = resolveRange({ range: "week" }, now);
    expect(businessDay(week.from)).toBe("2026-12-05"); // Saturday starts the work week
    expect(week.granularity).toBe("hour");
    const month = resolveRange({ range: "month" }, now);
    expect(month.days[0]).toBe("2026-12-01");
    expect(month.granularity).toBe("day");
    const custom = resolveRange({ range: "custom", from: "2026-12-10", to: "2026-11-20" }, now);
    expect(custom.days[0]).toBe("2026-11-20");
    expect(custom.days.at(-1)).toBe("2026-12-05"); // capped at today
  });
});

describe("KPI maths", () => {
  it("guards every division", () => {
    expect(safeDiv(5, 0)).toBeNull();
    expect(attainment(10, 0)).toBeNull();
    expect(onTimePct(0, 0)).toBeNull();
    expect(scrapPct(1, 0)).toBeNull();
    expect(oee({ plannedMin: 0, runMin: 0, idealKg: 0, producedKg: 0, rejectKg: 0 }).value).toBeNull();
    expect(fmtPct(null)).toBe("—");
  });
  it("computes OEE = A × P × Q", () => {
    const r = oee({ plannedMin: 600, runMin: 480, idealKg: 1000, producedKg: 900, rejectKg: 45 });
    expect(r.availability).toBeCloseTo(0.8);
    expect(r.performance).toBeCloseTo(0.9);
    expect(r.quality).toBeCloseTo(0.95);
    expect(r.value).toBeCloseTo(0.684);
  });
  it("does not cap attainment (overrun)", () => {
    expect(attainment(1150, 1000)).toBeCloseTo(1.15);
  });
  it("classifies work-order risk", () => {
    const base = { remainingKg: 1000, rateKgPerHour: 100, now: 0, due: 20 * HOUR };
    expect(riskOf({ ...base, availableHours: 12 })).toBe("on_track");
    expect(riskOf({ ...base, availableHours: 8 })).toBe("at_risk");
    expect(riskOf({ ...base, availableHours: 8, now: 21 * HOUR })).toBe("late");
    expect(riskOf({ ...base, rateKgPerHour: 0, availableHours: 12 })).toBe("at_risk");
    expect(riskOf({ ...base, remainingKg: 0, availableHours: 0, now: 21 * HOUR })).toBe("on_track");
  });
  it("groups Pareto into top 5 + Other", () => {
    const rows = pareto([1, 2, 3, 4, 5, 6, 7].map((v) => ({ reason: `r${v}`, value: v * 10 })));
    expect(rows).toHaveLength(6);
    expect(rows[0].reason).toBe("r7");
    expect(rows[5]).toMatchObject({ reason: "other", value: 30 });
    expect(rows[5].cumPct).toBeCloseTo(1);
    expect(pareto([{ reason: "a", value: 0 }])).toEqual([]);
  });
  it("formats", () => {
    expect(fmtKg(48210)).toBe("48,210 kg");
    expect(fmtKg(1_234_567)).toBe("1,234.6 t");
    expect(fmtDuration(135)).toBe("2 h 15 min");
    expect(fmtDuration(45)).toBe("45 min");
  });
});
