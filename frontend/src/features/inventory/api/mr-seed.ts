/** STAND-IN material requests (Production owns the real ones). One per scenario. */
import { items } from "./seed";
import type { MaterialRequest } from "../types";

const id = (sku: string) => items.find((i) => i.sku === sku)!.id;
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const mr = (n: number, ref: string, due: number, priority: MaterialRequest["priority"], lines: [sku: string, qty: number, uom: string][], status: MaterialRequest["status"] = "Open"): MaterialRequest => ({
  id: `mr_${n}`,
  number: `MR-26-${n}`,
  status,
  productionRequestId: `PRQ-26-${n}`,
  source: { type: ref.startsWith("SO") ? "MTO" : "MTS", ref },
  requiredBy: inDays(due),
  priority,
  lines: lines.map(([sku, qty, uom], i) => ({ id: `mr_${n}_l${i + 1}`, itemId: id(sku), qty, uom })),
});

export const demoMaterialRequests: MaterialRequest[] = [
  // Everything in stock; the wire is requested in coils.
  mr(1001, "SO-26-0141", 6, "Normal", [["RM-GIW-250", 4, "coil"], ["RM-MS-SQ60", 100, "pcs"]]),
  // Needs 4 t, 3 t free.
  mr(1002, "SO-26-0142", 5, "High", [["RM-PVC-CMP", 4, "t"]]),
  // No stock at all.
  mr(1003, "SO-26-0143", 12, "Normal", [["RM-COIL-CR12", 6, "t"]]),
  // Two requests competing for the same flat bar (640 pcs).
  mr(1004, "SO-26-0144", 4, "High", [["RM-MS-FLAT50", 500, "pcs"]]),
  mr(1005, "REP-26-021", 9, "Low", [["RM-MS-FLAT50", 300, "pcs"]]),
  // Cancelled while its stock is still locked (orphan).
  mr(1006, "SO-26-0139", 3, "Normal", [["CNS-HCL-33", 400, "L"]], "Cancelled"),
  // Already being issued to the floor.
  mr(1007, "REP-26-019", 1, "Normal", [["RM-ZN-SHG", 6, "t"], ["CNS-FLX-ZAC", 100, "kg"]]),
];
