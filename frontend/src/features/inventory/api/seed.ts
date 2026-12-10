/** Seeded item master and 30 days of stock history. Only `services.ts` and `api/index.ts` may import this. */
import type { ImportRecord, ItemMaster, ItemType, LocationCode, MovementType, Uom } from "../types";
import { round3, type MovementInput } from "../lib/ledger";

type Seed = [sku: string, name: string, type: ItemType, spec: string, uom: Uom, costAed: number, reorder: number | null, stock: [LocationCode, number][]];

const seeds: Seed[] = [
  // Raw materials
  ["RM-GIW-250", "GI wire 2.50 mm", "RM", "Low carbon, Zn 60 g/m², 500 kg coil", "kg", 3.42, 15000, [["WH-A", 14450], ["YARD", 4000]]],
  ["RM-GIW-315", "Galvanized steel wire 3.15 mm", "RM", "Zn 80 g/m², tensile 400–550 N/mm²", "kg", 3.45, 8000, [["WH-A", 12500]]],
  ["RM-GIW-400", "GI wire 4.00 mm heavy coat", "RM", "Zn 240 g/m², 800 kg coil", "kg", 3.95, 10000, [["WH-A", 7820]]],
  ["RM-GIW-200B", "GI binding wire 2.00 mm", "RM", "Soft annealed, 25 kg coil", "kg", 3.6, 2500, [["WH-A", 3125.5]]],
  ["RM-PVC-30G", "PVC coated wire 3.0/2.2 mm green", "RM", "RAL 6005, core Zn 60 g/m²", "kg", 4.65, 8000, [["WH-A", 9040]]],
  ["RM-PVC-25B", "PVC coated wire 2.5/1.8 mm black", "RM", "RAL 9005, UV stabilised", "kg", 4.8, 4000, [["WH-A", 1210]]],
  ["RM-COIL-HR20", "Steel coil HR 2.0 mm", "RM", "S235JR, 1250 mm wide", "MT", 2650, 5, [["YARD", 0.8]]],
  ["RM-COIL-GI15", "GI steel coil 1.5 mm Z275", "RM", "DX51D+Z275, 1000 mm wide", "MT", 3100, 10, [["YARD", 24.5]]],
  ["RM-COIL-CR12", "CR steel coil 1.2 mm", "RM", "DC01, 1250 mm wide", "MT", 2890, 4, [["YARD", 0]]],
  ["RM-ZN-SHG", "Zinc ingot SHG 99.995%", "RM", "ASTM B6, 25 kg ingots", "kg", 12.1, 30000, [["WH-A", 40000], ["YARD", 2300]]],
  ["RM-ZNAL5", "Zinc-aluminium alloy Zn-5%Al", "RM", "Galfan grade, 1 t jumbo", "kg", 12.9, 6000, [["WH-A", 5600]]],
  ["RM-MS-SQ60", "MS square tube 60×60×2.0 mm", "RM", "S235JR, 6 m length", "pcs", 98, 200, [["YARD", 480]]],
  ["RM-MS-RHS4020", "MS rectangular hollow section 40×20×1.5 mm", "RM", "S235JR, 6 m length", "pcs", 42, null, [["YARD", 1250]]],
  ["RM-MS-FLAT50", "MS flat bar 50×6 mm", "RM", "S275, 6 m length", "pcs", 36.5, 300, [["WH-A", 640]]],
  ["RM-PAL-STRIP", "Palisade pale steel strip 3.0 mm", "RM", "S355, slit 68 mm", "MT", 2900, 8, [["YARD", 12.2]]],
  ["RM-PVC-CMP", "PVC compound granules green", "RM", "Shore A 90, RAL 6005", "kg", 6.8, 1000, [["WH-A", 3000]]],
  // Finished goods
  ["FG-PST-6060-24", "MS post 60×60 mm, 2.4 m, pre-galvanised", "FG", "With cap and base plate", "pcs", 52, 1000, [["WH-B", 1880], ["YARD", 600]]],
  ["FG-PST-483-30", "Round post 48.3 mm, 3.0 m, HDG", "FG", "Hot-dip galvanised after fabrication", "pcs", 61, 800, [["WH-B", 640]]],
  ["FG-PST-761-30", "Gate post 76.1 mm × 3.0 m", "FG", "HDG, with hinge lugs", "pcs", 145, 50, [["WH-B", 128]]],
  ["FG-MSH-358", "358 security mesh panel 2.5 × 2.0 m", "FG", "76.2 × 12.7 mm aperture, 4 mm wire, PPC green", "pcs", 215, 300, [["YARD", 860]]],
  ["FG-MSH-868", "868 twin-wire mesh panel 2.0 × 2.5 m", "FG", "8/6/8 mm wires, galvanised", "pcs", 168, 400, [["WH-B", 1320]]],
  ["FG-MSH-WLD", "Welded mesh panel 50×50×4 mm, 1.2 × 2.4 m", "FG", "Galvanised after welding", "pcs", 74, 200, [["WH-B", 0]]],
  ["FG-CL-50-18", "Chain link roll 50×50 mm, 1.8 m × 25 m", "FG", "GI 2.5 mm wire", "roll", 185, 150, [["WH-B", 400], ["YARD", 140]]],
  ["FG-CL-PVC-20", "Chain link roll PVC green 2.0 m × 25 m", "FG", "3.0/2.2 mm PVC coated", "roll", 239, 120, [["WH-B", 96]]],
  ["FG-CL-60-15", "Chain link roll 60×60 mm, 1.5 m × 25 m", "FG", "GI 2.0 mm wire", "roll", 152, null, [["WH-B", 310]]],
  ["FG-PAL-W24", "Palisade panel W-pale 2.4 m × 2.75 m", "FG", "Triple-pointed, HDG + PPC black", "set", 980, 40, [["YARD", 74]]],
  ["FG-PAL-D18", "Palisade panel D-pale 1.8 m × 2.75 m", "FG", "HDG", "set", 820, 25, [["YARD", 18]]],
  ["FG-BW-25", "Barbed wire roll 2.5 mm × 200 m", "FG", "4-point, 75 mm spacing", "roll", 95, 100, [["WH-B", 410]]],
  ["FG-RZW-BTO22", "Razor wire BTO-22, 450 mm coil", "FG", "Concertina, 10 m extended", "coil", 78, 80, [["WH-B", 260]]],
  ["FG-GATE-SG10", "Single swing gate 1.0 × 2.0 m", "FG", "Mesh infill, HDG + PPC green", "set", 1250, 5, [["WH-B", 0]]],
  // Consumables
  ["CNS-FLX-ZAC", "Flux zinc ammonium chloride", "Consumable", "Double salt, 50 kg bag", "kg", 6.1, 500, [["STORE", 950]]],
  ["CNS-HCL-33", "Hydrochloric acid 33%", "Consumable", "Technical grade, IBC 1,000 L", "L", 0.95, 2000, [["STORE", 3800]]],
  ["CNS-WLD-ER70", "Welding wire ER70S-6 1.0 mm", "Consumable", "15 kg spool", "kg", 7.8, 300, [["STORE", 225]]],
  ["CNS-PNT-ZRP", "Zinc-rich primer", "Consumable", "", "L", 45, null, [["STORE", 140]]],
  ["CNS-STRAP-PET", "PET strapping 16 mm", "Consumable", "1,000 m roll", "roll", 115, 20, [["STORE", 38]]],
  ["CNS-STRETCH", "Stretch film 500 mm", "Consumable", "23 micron", "roll", 32, 30, [["STORE", 0]]],
  // Spares
  ["SPR-DIE-TC250", "Tungsten carbide drawing die 2.50 mm", "Spare", "For wire drawing line 2", "pcs", 380, 10, [["STORE", 24]]],
  ["SPR-BRG-6205", "Bearing 6205-2RS", "Spare", "Sealed, C3 clearance", "pcs", 28, 12, [["STORE", 6]]],
  ["SPR-WLD-TIP", "Spot-weld electrode tip CuCrZr", "Spare", "Mesh welding machine", "pcs", 19, 50, [["STORE", 140]]],
  ["SPR-BELT-B68", "Drive belt B-68", "Spare", "Classical V-belt", "pcs", 42, null, [["STORE", 9]]],
  ["SPR-CUT-BLD", "Mesh cutter blade", "Spare", "Hardened D2 steel, for 868 line", "pcs", 260, 4, [["STORE", 0]]],
  // Opening balances previously held in Sales' separate inventoryMock store.
  // Exact catalog codes; similar-looking inventory products remain separate SKUs.
  ["CLF-24", "Chain link fence 2.4 m", "FG", "", "m", 31, null, [["WH-B", 5200]]],
  ["CLF-30", "Chain link fence 3.0 m", "FG", "", "m", 40, null, [["WH-B", 640]]],
  ["WMP-20", "Welded mesh panel 2.0 x 2.5 m", "FG", "", "pcs", 128, null, [["WH-B", 310]]],
  ["WMP-358", "358 security mesh panel 2.4 m", "FG", "", "pcs", 238, null, [["WH-B", 120]]],
  ["PAL-24", "Palisade fence 2.4 m W-section", "FG", "", "m", 118, null, [["WH-B", 300]]],
  ["GAB-211", "Gabion basket 2 x 1 x 1 m", "FG", "", "pcs", 64, null, [["WH-B", 900]]],
  ["GAB-M", "Gabion mattress 3 x 2 x 0.3 m", "FG", "", "pcs", 98, null, [["WH-B", 60]]],
  ["GTE-SLD8", "Cantilever sliding gate 8 m", "FG", "", "set", 12900, null, [["WH-B", 1]]],
  ["GTE-SW4", "Double swing gate 4 m", "FG", "", "set", 4300, null, [["WH-B", 4]]],
  ["GTX-200", "Non-woven geotextile 200 gsm", "FG", "", "sqm", 3.1, null, [["WH-B", 18000]]],
  ["GGD-40", "HDPE biaxial geogrid 40 kN", "FG", "", "sqm", 7.9, null, [["WH-B", 2400]]],
];

const BATCHED = /^RM-(GIW|PVC-[0-9]|COIL|ZN|PAL)/;
const altUom = (sku: string, uom: Uom): ItemMaster["altUom"] =>
  uom === "kg" ? { uom: "MT", factor: 0.001 }
    : uom === "MT" ? { uom: "kg", factor: 1000 }
    : uom === "roll" && sku.startsWith("FG-CL") ? { uom: "m", factor: 25 }
    : null;

const COIL_KG: Record<string, number> = { "RM-GIW-250": 500, "RM-GIW-315": 800, "RM-GIW-400": 800, "RM-GIW-200B": 25 };
const packs = (sku: string, uom: Uom): Record<string, number> => {
  if (uom === "kg") return { t: 1000, MT: 1000, ...(COIL_KG[sku] ? { coil: COIL_KG[sku] } : {}) };
  if (uom === "MT") return { t: 1, kg: 0.001, ...(sku.startsWith("RM-COIL") ? { coil: 12 } : {}) };
  return {};
};

export const items: ItemMaster[] = seeds.map(([sku, name, type, spec, uom, , reorder], i) => ({
  id: `inv_${(i + 1).toString().padStart(3, "0")}`,
  sku, name, type, spec, uom, reorderLevel: reorder, batchTracked: BATCHED.test(sku), altUom: altUom(sku, uom), packs: packs(sku, uom),
}));

/** Items with a delivery waiting for inspection. */
const IN_QC: Record<string, number> = { "RM-GIW-250": 4000, "RM-ZN-SHG": 2500, "RM-COIL-GI15": 6.5, "FG-MSH-358": 60 };

const DAY = 86_400_000;

/**
 * Deterministic history ending at the seed quantities: opening 30 days ago, then
 * issues/dispatches and one receipt. Never dips below zero.
 */
export function buildHistory(now: number): MovementInput[] {
  const out: MovementInput[] = [];
  seeds.forEach(([sku, , type, , uom, costAed, reorder, stock], index) => {
    const item = items[index];
    const whole = uom !== "kg" && uom !== "MT" && uom !== "L";
    const fit = (n: number) => (whole ? Math.round(n) : round3(n));
    const cost = Math.round(costAed * 100);
    const inbound: MovementType = type === "FG" ? "FG_RECEIPT" : "GRN";
    const outbound: MovementType = type === "FG" ? "DISPATCH" : "ISSUE";
    const add = (day: number, location: LocationCode, qty: number, kind: MovementType, batch: string, unitCost = cost, hours = index % 9) => {
      if (!qty) return;
      const doc = kind === "OPENING" ? "OPENING" : kind === "GRN" ? "GRN" : kind === "ISSUE" ? "MI" : kind === "DISPATCH" ? "DN" : "FGR";
      out.push({
        itemId: item.id, locationId: location, batch, qty, unitCost, type: kind,
        sourceDoc: { type: doc, id: `${doc}-26-${String(1000 + out.length)}` },
        createdBy: kind === "DISPATCH" ? "Priya Nair" : kind === "ISSUE" ? "Arun Menon" : "Omar Haddad",
        createdAt: new Date(now - day * DAY - hours * 3_600_000).toISOString(),
      });
    };
    stock.forEach(([location, target], slot) => {
      const batch = item.batchTracked ? `H${2400 + index}${"AB"[slot] ?? "C"}` : "";
      const second = item.batchTracked && slot === 0 ? fit(target * 0.3) : 0;
      const main = round3(target - second);
      const base = fit(Math.max(target * 0.4, reorder ?? 0, whole ? 10 : 20));
      const out1 = fit(base * 0.5), receipt = fit(base * 0.6), out2 = fit(base * 0.7);
      add(30, location, round3(main + base), "OPENING", batch);
      add(24 - (index % 3), location, -out1, outbound, batch);
      add(17 - (index % 4), location, receipt, inbound, batch, Math.round(cost * (1 + ((index % 5) - 2) / 100)));
      add(9 - (index % 3), location, -out2, outbound, batch);
      // Whatever is left over brings the balance exactly to the target.
      add(1 + (index % 4), location, -round3(base + receipt - out1 - out2), outbound, batch);
      if (second) add(12, location, second, inbound, `H${2400 + index}N`);
    });
    if (IN_QC[sku]) add(1, "QC", IN_QC[sku], inbound, item.batchTracked ? `H${2400 + index}Q` : "", cost, 2);
  });
  // The ledger replays in time order.
  return out.sort((a, b) => a.createdAt!.localeCompare(b.createdAt!));
}

const day = (n: number) => new Date(Date.now() - n * DAY).toISOString();

export const importHistory: ImportRecord[] = [
  { id: "imp_003", at: day(2), fileName: "stock-take-wh-b-nov.xlsx", size: 48_210, user: "Priya Nair", ok: 38, failed: 0, status: "Completed", skus: ["FG-PST-6060-24", "FG-MSH-868"] },
  { id: "imp_002", at: day(9), fileName: "new-spares-q4.csv", size: 3_874, user: "Faisal Ahmed", ok: 5, failed: 2, status: "Partial", skus: ["SPR-BRG-6205"],
    errorCsv: "line,sku,material,qty,uom,location,error\r\n4,SPR-BRG-6205,Bearing 6205-2RS,12,pcs,STORE,SKU already exists\r\n7,SPR-SEAL-40,Oil seal 40×62×8,,pcs,STORE,Qty is required" },
  { id: "imp_001", at: day(31), fileName: "opening-balance-2026.xlsx", size: 212_600, user: "Faisal Ahmed", ok: 0, failed: 3, status: "Failed", skus: [],
    errorCsv: "line,sku,material,qty,uom,location,error\r\n2,RM-X,Unknown,10,bags,WH-A,Unknown UOM “bags”" },
];
