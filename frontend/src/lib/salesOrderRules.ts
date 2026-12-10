import { can, type SessionUser } from "./permissions";
import { documentTotals, toAedMinor, toMinor } from "./salesMath";
import {
  terminalOrderStatuses,
  type OrderCustomer,
  type SalesOrderAction,
  type SalesOrderLine,
  type SalesOrderStatus,
} from "../types/salesOrder";

/** Days ahead that count as "this week" for dispatch planning. */
export const DISPATCH_WINDOW_DAYS = 7;

export function advanceRequired(
  order: { advanceType: "percent" | "amount"; advanceValue: number },
  grandTotal: number,
) {
  const value = Number.isFinite(order.advanceValue) ? order.advanceValue : 0;
  return order.advanceType === "percent" ? Math.round((grandTotal * value) / 100) : toMinor(value);
}

/**
 * Credit check in AED: outstanding + this order over the limit, or any overdue invoices.
 * A limit of 0 means no credit account has been set up yet (e.g. a customer just created
 * from a client enquiry), so there is no limit to breach and no hold on that account.
 */
export function creditCheck(customer: Pick<OrderCustomer, "creditLimit" | "outstanding" | "overdue">, orderTotal: number, rate: number) {
  const exposure = customer.outstanding + toAedMinor(orderTotal, rate);
  const reasons: string[] = [];
  if (customer.creditLimit > 0 && exposure > customer.creditLimit) reasons.push("Outstanding balance plus this order is over the credit limit.");
  if (customer.overdue > 0) reasons.push("The customer has overdue invoices.");
  return { hold: reasons.length > 0, reasons, exposure, available: customer.creditLimit - customer.outstanding };
}

export const lineBalance = (line: Pick<SalesOrderLine, "qty" | "dispatched">) =>
  Math.max(0, Math.round((line.qty - line.dispatched) * 1000) / 1000);
export function dispatchedPct(lines: Pick<SalesOrderLine, "qty" | "dispatched">[]) {
  const ordered = lines.reduce((sum, line) => sum + line.qty, 0);
  const dispatched = lines.reduce((sum, line) => sum + Math.min(line.dispatched, line.qty), 0);
  return ordered > 0 ? (dispatched / ordered) * 100 : 0;
}
export function isDelayed(order: { status: SalesOrderStatus; deliveryDate: string; lines: SalesOrderLine[] }, today: string) {
  return (
    order.status !== "draft" &&
    !terminalOrderStatuses.includes(order.status) &&
    order.deliveryDate < today &&
    dispatchedPct(order.lines) < 100
  );
}
/** After confirmation (and any holds): ready if every line is fully reserved, else waiting for production. */
export function postConfirmStatus(lines: SalesOrderLine[]): SalesOrderStatus {
  return lines.every((line) => line.fulfilment === "stock" && line.reserved >= line.qty)
    ? "ready_to_dispatch"
    : "confirmed";
}

/** Orders in these statuses can have goods dispatched. */
export const dispatchableStatuses: SalesOrderStatus[] = ["confirmed", "in_production", "ready_to_dispatch", "partially_dispatched"];
/** Why an order can't be dispatched, or null when it can. */
export function dispatchBlockReason(status: SalesOrderStatus): string | null {
  if (dispatchableStatuses.includes(status)) return null;
  switch (status) {
    case "draft":
      return "Confirm the order before dispatching.";
    case "on_hold_credit":
      return "The order is on credit hold. Finance has to release it first.";
    case "awaiting_advance":
      return "Waiting for the advance payment.";
    case "cancelled":
      return "The order is cancelled.";
    case "closed":
    case "closed_short":
      return "The order is closed.";
    default:
      return "Everything on this order has been dispatched.";
  }
}
/** Status after goods leave or come back: dispatched, partially dispatched, or the pre-dispatch status. */
export function statusAfterDispatch(status: SalesOrderStatus, lines: SalesOrderLine[]): SalesOrderStatus {
  if (![...dispatchableStatuses, "dispatched"].includes(status)) return status;
  if (lines.every((line) => line.dispatched >= line.qty)) return "dispatched";
  if (lines.some((line) => line.dispatched > 0)) return "partially_dispatched";
  return status === "dispatched" || status === "partially_dispatched" ? postConfirmStatus(lines) : status;
}

export function salesOrderActions(
  order: {
    status: SalesOrderStatus;
    createdBy: string;
    lines: SalesOrderLine[];
    advanceType: "percent" | "amount";
    advanceValue: number;
    advanceReceived: number;
  },
  user: SessionUser,
): Set<SalesOrderAction> {
  const actions = new Set<SalesOrderAction>(["print"]);
  const { status } = order;
  if (terminalOrderStatuses.includes(status)) return actions;
  const anyDispatched = order.lines.some((line) => line.dispatched > 0);
  if (status === "draft") {
    if (can(user, "salesOrder.create")) actions.add("edit");
    if (can(user, "salesOrder.confirm")) actions.add("confirm");
    if (can(user, "salesOrder.create") || can(user, "salesOrder.cancel")) actions.add("cancel");
    return actions;
  }
  if (can(user, "salesOrder.amend") && status !== "invoiced") actions.add("amend");
  if (status === "on_hold_credit" && can(user, "salesOrder.release_credit_hold") && order.createdBy !== user.id)
    actions.add("release_hold");
  const required = advanceRequired(order, documentTotals(order.lines).total);
  if (required > order.advanceReceived && can(user, "salesOrder.record_payment")) actions.add("record_advance");
  if (dispatchableStatuses.includes(status) && order.lines.some((line) => lineBalance(line) > 0) && can(user, "salesOrder.create"))
    actions.add("create_dispatch");
  if (!anyDispatched && can(user, "salesOrder.cancel")) actions.add("cancel");
  if (anyDispatched && can(user, "salesOrder.cancel") && order.lines.some((line) => lineBalance(line) > 0))
    actions.add("close_short");
  return actions;
}
