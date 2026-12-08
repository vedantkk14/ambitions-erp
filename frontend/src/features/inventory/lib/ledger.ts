/**
 * Append-only stock ledger. Balances are always derived from movements.
 * Posting is synchronous, so check-and-append can't interleave with another post
 * (the mock equivalent of a row lock). The Django version needs select_for_update.
 */
import { LOCATIONS, type LocationCode, type MovementType, type SourceDoc, type StockMovement } from "../types";

export const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const isQcHold = (location: string) => LOCATIONS.some((l) => l.code === location && l.isQcHold);

export interface MovementInput {
  itemId: string;
  locationId: LocationCode;
  batch?: string;
  qty: number;
  /** Fils per base UOM. Ignored for outbound movements (they leave at average cost). */
  unitCost?: number;
  type: MovementType;
  sourceDoc: SourceDoc;
  createdBy: string;
  createdAt?: string;
}

export class StockError extends Error {
  constructor(public code: "insufficient" | "invalidQty" | "unknownItem" | "unknownLocation" | "batchRequired" | "unknownLock" | "qcHold" | "locked" | "lockClosed" | "reasonRequired" | "unknownMr" | "unknownUom", message: string) {
    super(message);
    this.name = "StockError";
  }
}

export interface LedgerItem { id: string; sku: string; uom: string; batchTracked: boolean }

export function createLedger(findItem: (id: string) => LedgerItem | undefined) {
  const movements: StockMovement[] = [];
  const balances = new Map<string, number>();
  /** Per item: on hand and weighted average cost, kept in step with the movements. */
  const costs = new Map<string, { onHand: number; avg: number }>();
  const key = (itemId: string, location: string, batch: string) => `${itemId}|${location}|${batch}`;

  const balance = (itemId: string, location: string, batch = "") => balances.get(key(itemId, location, batch)) ?? 0;
  const averageCost = (itemId: string) => costs.get(itemId)?.avg ?? 0;

  /** All-or-nothing: every input is checked before any movement is written. */
  function postMany(inputs: MovementInput[]): StockMovement[] {
    const pending = new Map<string, number>();
    for (const input of inputs) {
      const item = findItem(input.itemId);
      if (!item) throw new StockError("unknownItem", `Unknown item ${input.itemId}.`);
      if (!LOCATIONS.some((l) => l.code === input.locationId)) throw new StockError("unknownLocation", `Unknown location ${input.locationId}.`);
      if (!Number.isFinite(input.qty) || round3(input.qty) === 0) throw new StockError("invalidQty", `Quantity for ${item.sku} must be a non-zero number.`);
      const batch = item.batchTracked ? (input.batch ?? "").trim() : "";
      if (item.batchTracked && !batch) throw new StockError("batchRequired", `${item.sku} is batch-tracked: a batch / heat number is required.`);
      const k = key(item.id, input.locationId, batch);
      const before = pending.get(k) ?? balances.get(k) ?? 0;
      const after = round3(before + input.qty);
      if (after < 0) {
        throw new StockError("insufficient", `Not enough ${item.sku} in ${input.locationId}${batch ? ` (batch ${batch})` : ""}: ${before} ${item.uom} on hand, ${-round3(input.qty)} ${item.uom} requested.`);
      }
      pending.set(k, after);
    }

    return inputs.map((input) => {
      const item = findItem(input.itemId)!;
      const batch = item.batchTracked ? input.batch!.trim() : "";
      const qty = round3(input.qty);
      const cost = costs.get(item.id) ?? { onHand: 0, avg: 0 };
      const unitCost = qty > 0 ? input.unitCost ?? cost.avg : cost.avg;
      // Weighted average moves on inbound stock only; a transfer just relocates it.
      if (qty > 0 && input.type !== "TRANSFER_IN") cost.avg = (cost.onHand * cost.avg + qty * unitCost) / (cost.onHand + qty);
      cost.onHand = round3(cost.onHand + qty);
      costs.set(item.id, cost);
      const k = key(item.id, input.locationId, batch);
      balances.set(k, round3((balances.get(k) ?? 0) + qty));
      const movement: StockMovement = Object.freeze({
        id: `mv_${String(movements.length + 1).padStart(5, "0")}`,
        itemId: item.id, locationId: input.locationId, batch, qty, unitCost: Math.round(unitCost), type: input.type,
        sourceDoc: Object.freeze({ ...input.sourceDoc }), createdBy: input.createdBy, createdAt: input.createdAt ?? new Date().toISOString(),
      });
      movements.push(movement);
      return movement;
    });
  }

  /** Non-zero balances for one item, per location + batch. */
  function balancesFor(itemId: string) {
    const out: { location: LocationCode; batch: string; qty: number }[] = [];
    for (const [k, qty] of balances) {
      const [id, location, batch] = k.split("|");
      if (id === itemId && qty !== 0) out.push({ location: location as LocationCode, batch, qty });
    }
    return out.sort((a, b) => a.location.localeCompare(b.location) || a.batch.localeCompare(b.batch));
  }

  return {
    post: (input: MovementInput) => postMany([input])[0],
    postMany,
    balance,
    balancesFor,
    averageCost,
    /** A copy: the ledger itself can't be edited from outside. */
    movements: (): StockMovement[] => movements.slice(),
  };
}
