import { masterSeed } from "./seed";
import type { MasterKey } from "./registry";

/**
 * The one place that maps legacy mock names ("m", "pcs", "nos", …) to master codes and ids,
 * so seeded quotations, orders and dispatches keep rendering.
 *
 * Mock ids are the 1-based position in `masterSeed`. A fresh database seeded with
 * `manage.py seed_masters` produces the same ids; TODO: resolve by code once sales talks to the API.
 */
const legacyUom: Record<string, string> = {
  m: "M", pcs: "NOS", nos: "NOS", set: "SET", "m²": "SQM", sqm: "SQM", kg: "KG", ton: "TON",
  t: "TON", roll: "ROLL", coil: "COIL", bundle: "BUNDLE", pallet: "PALLET", ltr: "LTR", l: "LTR",
};

export const legacyUomCode = (name: string): string => legacyUom[name.trim().toLowerCase()] ?? "NOS";

export function masterSeedId(key: MasterKey, code: string): number {
  const index = masterSeed[key].findIndex((row) => row.code === code);
  if (index < 0) throw new Error(`Unknown ${key} code ${code}`);
  return index + 1;
}
export const uomIdFromLegacy = (name: string) => masterSeedId("uoms", legacyUomCode(name));

export function seedRow(key: MasterKey, id: number) {
  return masterSeed[key][id - 1];
}
/** Symbol shown next to quantities, from the seed (used where the live list is not loaded). */
export function uomSymbolFallback(id: number | undefined | null, legacy?: string): string {
  if (id) return String(seedRow("uoms", id)?.symbol ?? legacy ?? "");
  return legacy ?? "";
}
