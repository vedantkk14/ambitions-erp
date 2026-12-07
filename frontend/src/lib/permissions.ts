import { useSyncExternalStore } from "react";
import type { QuotationAction, QuotationStatus } from "../types/quotation";

export type Role = "sales_executive" | "sales_manager" | "finance_manager" | "director";
export type Permission =
  | "quotation.create"
  | "quotation.edit"
  | "quotation.send"
  | "quotation.approve"
  | "quotation.convert"
  | "quotation.view_cost"
  | "salesOrder.create"
  | "salesOrder.confirm"
  | "salesOrder.amend"
  | "salesOrder.cancel"
  | "salesOrder.view_cost"
  | "salesOrder.record_payment"
  | "salesOrder.release_credit_hold";
export interface SessionUser {
  id: string;
  name: string;
  role: Role;
}

/** Mock users until Django auth is connected. */
export const salespeople = [
  { id: "u-omar", name: "Omar Khalid" },
  { id: "u-ravi", name: "Ravi Menon" },
  { id: "u-sara", name: "Sara Nasser" },
  { id: "u-faisal", name: "Faisal Ahmed" },
];
const users = [...salespeople, { id: "u-leena", name: "Leena Joseph" }];
export const userName = (id: string) => users.find((user) => user.id === id)?.name ?? "Unknown";

const quoteBase: Permission[] = [
  "quotation.create",
  "quotation.edit",
  "quotation.send",
  "quotation.convert",
];
const orderBase: Permission[] = ["salesOrder.create", "salesOrder.confirm", "salesOrder.amend"];
export const roles: Record<
  Role,
  { label: string; userId: string; permissions: Permission[] }
> = {
  sales_executive: { label: "Sales Executive", userId: "u-omar", permissions: [...quoteBase, ...orderBase] },
  sales_manager: {
    label: "Sales Manager",
    userId: "u-sara",
    permissions: [
      ...quoteBase, "quotation.approve", "quotation.view_cost",
      ...orderBase, "salesOrder.cancel", "salesOrder.view_cost",
    ],
  },
  finance_manager: {
    label: "Finance Manager",
    userId: "u-leena",
    permissions: ["salesOrder.view_cost", "salesOrder.record_payment", "salesOrder.release_credit_hold"],
  },
  director: {
    label: "Director",
    userId: "u-faisal",
    permissions: [
      ...quoteBase, "quotation.approve", "quotation.view_cost",
      ...orderBase, "salesOrder.cancel", "salesOrder.view_cost",
      "salesOrder.record_payment", "salesOrder.release_credit_hold",
    ],
  },
};

const STORAGE_KEY = "ambitions-dev-role";
function storedRole(): Role {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value && value in roles) return value as Role;
  } catch {
    /* Storage may be disabled. */
  }
  return "director";
}
let currentRole = storedRole();
const listeners = new Set<() => void>();
export function setRole(role: Role) {
  currentRole = role;
  try {
    localStorage.setItem(STORAGE_KEY, role);
  } catch {
    /* Keep the role for this session only. */
  }
  listeners.forEach((listener) => listener());
}
const sessions = Object.fromEntries(
  (Object.keys(roles) as Role[]).map((role) => [
    role,
    { id: roles[role].userId, name: userName(roles[role].userId), role },
  ]),
) as Record<Role, SessionUser>;
export const currentUser = () => sessions[currentRole];
export const can = (user: SessionUser, permission: Permission) =>
  roles[user.role].permissions.includes(permission);

export function useSession() {
  const role = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => currentRole,
  );
  const user = sessions[role];
  return { user, can: (permission: Permission) => can(user, permission) };
}

/** The status flow: which actions this user may take on this quote today. */
export function quotationActions(
  quote: {
    status: QuotationStatus;
    createdBy: string;
    validUntil: string;
    salesOrderRef: string | null;
    supersededBy: string | null;
  },
  user: SessionUser,
  today: string,
): Set<QuotationAction> {
  const actions = new Set<QuotationAction>(["print"]);
  if (can(user, "quotation.create")) actions.add("duplicate");
  if (quote.supersededBy) return actions;
  const edit = can(user, "quotation.edit");
  const notExpired = quote.validUntil >= today;
  switch (quote.status) {
    case "draft":
      if (edit) actions.add("edit").add("submit");
      break;
    case "pending_approval":
      if (can(user, "quotation.approve") && quote.createdBy !== user.id)
        actions.add("approve").add("reject");
      break;
    case "approved":
      if (can(user, "quotation.send")) actions.add("send");
      if (edit) actions.add("revise");
      break;
    case "sent":
      if (edit) actions.add("won").add("lost").add("revise");
      break;
    case "expired":
      if (edit) actions.add("revise");
      break;
    case "won":
    case "lost":
      break;
  }
  const convertible =
    quote.status === "won" ||
    ((quote.status === "approved" || quote.status === "sent") && notExpired);
  if (convertible && !quote.salesOrderRef && can(user, "quotation.convert") && can(user, "salesOrder.create"))
    actions.add("convert");
  return actions;
}
