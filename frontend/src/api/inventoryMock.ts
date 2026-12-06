// Mock finished-goods (FG) stock for Customer Orders. Replace with /api/inventory/.
// Services (installation, civil works) are not stocked: availability is null.

interface Reservation {
  orderId: string;
  lineId: string;
  itemId: string;
  qty: number;
}
const onHand: Record<string, number> = {
  "i-clf24": 5200,
  "i-clf30": 640,
  "i-wmp20": 310,
  "i-wmp358": 120,
  "i-pal24": 300,
  "i-gab211": 900,
  "i-gabm": 60,
  "i-gte-sld8": 1,
  "i-gte-sw4": 4,
  "i-gtx200": 18000,
  "i-ggd40": 2400,
};
const reservations: Reservation[] = [];
const delay = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));

export const isStocked = (itemId: string | null) => !!itemId && itemId in onHand;
/** Free FG quantity, after other orders' reservations. Excludes an order's own reservations if given. */
export function availableNow(itemId: string, excludeOrderId?: string) {
  if (!isStocked(itemId)) return null;
  const reserved = reservations
    .filter((r) => r.itemId === itemId && r.orderId !== excludeOrderId)
    .reduce((sum, r) => sum + r.qty, 0);
  return Math.max(0, Math.round((onHand[itemId] - reserved) * 1000) / 1000);
}
export async function getAvailable(itemId: string, excludeOrderId?: string) {
  await delay();
  return availableNow(itemId, excludeOrderId);
}
export async function getAvailability(itemIds: string[], excludeOrderId?: string) {
  await delay();
  return Object.fromEntries(
    [...new Set(itemIds)].map((id) => [id, availableNow(id, excludeOrderId)]),
  ) as Record<string, number | null>;
}
/** Reserves up to qty; returns the quantity actually reserved. */
export function reserve(orderId: string, lineId: string, itemId: string, qty: number) {
  const free = availableNow(itemId) ?? 0;
  const amount = Math.min(free, qty);
  if (amount > 0) reservations.push({ orderId, lineId, itemId, qty: amount });
  return amount;
}
/** Releases all of an order's reservations, or one line's. Returns the quantity released. */
export function releaseReservation(orderId: string, lineId?: string) {
  let released = 0;
  for (let index = reservations.length - 1; index >= 0; index -= 1) {
    const r = reservations[index];
    if (r.orderId === orderId && (!lineId || r.lineId === lineId)) {
      released += r.qty;
      reservations.splice(index, 1);
    }
  }
  return released;
}
/**
 * Goods leave the store on a loaded dispatch: reduces on-hand stock and uses up the
 * order line's own reservation first. Returns false if there isn't enough stock.
 */
export function issueStock(orderId: string, lineId: string, itemId: string, qty: number) {
  if (!isStocked(itemId)) return true;
  if ((availableNow(itemId, orderId) ?? 0) + 1e-9 < qty) return false;
  let left = qty;
  for (let index = reservations.length - 1; index >= 0 && left > 0; index -= 1) {
    const r = reservations[index];
    if (r.orderId !== orderId || r.lineId !== lineId) continue;
    const used = Math.min(r.qty, left);
    r.qty = Math.round((r.qty - used) * 1000) / 1000;
    left = Math.round((left - used) * 1000) / 1000;
    if (r.qty <= 0) reservations.splice(index, 1);
  }
  onHand[itemId] = Math.round((onHand[itemId] - qty) * 1000) / 1000;
  return true;
}
/** Dev only: changes stock to test the "Availability changed" dialog. */
export function simulateStockChange(itemId: string, delta: number) {
  if (isStocked(itemId)) onHand[itemId] = Math.max(0, onHand[itemId] + delta);
}
