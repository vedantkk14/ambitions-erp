import { z } from "zod";
import {
  attachmentSchema,
  activitySchema,
  catalogItemSchema,
  currencySchema,
  customerSchema,
  quotationLineSchema,
} from "./quotation";

export const salesOrderStatuses = [
  "draft",
  "confirmed",
  "on_hold_credit",
  "awaiting_advance",
  "in_production",
  "ready_to_dispatch",
  "partially_dispatched",
  "dispatched",
  "partially_invoiced",
  "invoiced",
  "closed",
  "closed_short",
  "cancelled",
] as const;
export const salesOrderStatusSchema = z.enum(salesOrderStatuses);
export type SalesOrderStatus = z.infer<typeof salesOrderStatusSchema>;
export const salesOrderStatusLabels: Record<SalesOrderStatus, string> = {
  draft: "Draft",
  confirmed: "Confirmed",
  on_hold_credit: "On hold – Credit",
  awaiting_advance: "Awaiting advance",
  in_production: "In production",
  ready_to_dispatch: "Ready to dispatch",
  partially_dispatched: "Partially dispatched",
  dispatched: "Dispatched",
  partially_invoiced: "Partially invoiced",
  invoiced: "Invoiced",
  closed: "Closed",
  closed_short: "Closed short",
  cancelled: "Cancelled",
};
/** Statuses where the order is confirmed and still has work to do. */
export const openOrderStatuses: SalesOrderStatus[] = [
  "confirmed", "on_hold_credit", "awaiting_advance", "in_production", "ready_to_dispatch",
  "partially_dispatched", "dispatched", "partially_invoiced",
];
export const terminalOrderStatuses: SalesOrderStatus[] = ["closed", "closed_short", "cancelled"];

/** List tabs group the 13 statuses into a few buckets. */
export const orderStatusGroups = {
  draft: ["draft"],
  active: ["confirmed", "in_production", "ready_to_dispatch"],
  on_hold: ["on_hold_credit", "awaiting_advance"],
  dispatching: ["partially_dispatched"],
  completed: ["dispatched", "partially_invoiced", "invoiced", "closed", "closed_short"],
  cancelled: ["cancelled"],
} as const satisfies Record<string, readonly SalesOrderStatus[]>;
export type OrderStatusGroup = keyof typeof orderStatusGroups;
export const orderStatusGroupLabels: Record<OrderStatusGroup, string> = {
  draft: "Draft",
  active: "Active",
  on_hold: "On hold",
  dispatching: "Dispatching",
  completed: "Completed",
  cancelled: "Cancelled",
};
export const groupOfStatus = (status: SalesOrderStatus) =>
  (Object.keys(orderStatusGroups) as OrderStatusGroup[]).find((group) =>
    (orderStatusGroups[group] as readonly SalesOrderStatus[]).includes(status),
  )!;

export const fulfilmentTypes = ["stock", "mto"] as const;
export const fulfilmentLabels = { stock: "From stock", mto: "Make to order" } as const;

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.");

export const salesOrderLineSchema = quotationLineSchema.extend({
  fulfilment: z.enum(fulfilmentTypes),
  /** Quantities managed by the system (reservations, production, dispatch, invoicing). */
  reserved: z.number(),
  produced: z.number(),
  dispatched: z.number(),
  invoiced: z.number(),
});
export type SalesOrderLine = z.infer<typeof salesOrderLineSchema>;

export const salesOrderFieldsSchema = z.object({
  customerId: z.string().min(1, "Choose a customer."),
  contactId: z.string().nullable(),
  lpoNumber: z.string().trim(),
  lpoDate: z.union([dateString, z.literal("")]),
  lpoAttachment: attachmentSchema.nullable(),
  projectName: z.string().trim(),
  sectorId: z.number().nullish(),
  jobTypeId: z.number().nullish(),
  scopeOfWorkId: z.number().nullish(),
  siteAddress: z.string().trim(),
  orderDate: dateString,
  deliveryDate: dateString,
  salespersonId: z.string().min(1, "Choose a salesperson."),
  currency: currencySchema,
  exchangeRate: z
    .number({ invalid_type_error: "Enter an exchange rate." })
    .gt(0, "Exchange rate must be more than 0."),
  paymentTerms: z.string().trim(),
  advanceType: z.enum(["percent", "amount"]),
  advanceValue: z
    .number({ invalid_type_error: "Enter an advance, or 0." })
    .min(0, "Advance can't be negative."),
  notes: z.string(),
  useSections: z.boolean(),
  lines: z.array(salesOrderLineSchema).min(1, "Add at least one line."),
  attachments: z.array(attachmentSchema),
  quotationId: z.string().nullable(),
  quotationNumber: z.string().nullable(),
  quotationRevision: z.number().nullable(),
});
export const salesOrderFormSchema = salesOrderFieldsSchema.superRefine((value, ctx) => {
  if (value.deliveryDate < value.orderDate)
    ctx.addIssue({ code: "custom", path: ["deliveryDate"], message: "Delivery date must be on or after the order date." });
  if (value.advanceType === "percent" && value.advanceValue > 100)
    ctx.addIssue({ code: "custom", path: ["advanceValue"], message: "Use 0–100%." });
});
export type SalesOrderForm = z.infer<typeof salesOrderFieldsSchema>;

export const productionRequestSchema = z.object({
  id: z.string(),
  lineId: z.string(),
  qty: z.number(),
  status: z.enum(["Requested", "In progress", "Completed"]),
});
export const deliverySchema = z.object({
  id: z.string(),
  number: z.string(),
  date: z.string(),
  status: z.enum(["Dispatched", "Delivered"]),
  vehicle: z.string(),
  summary: z.string(),
});
export const invoiceSchema = z.object({
  id: z.string(),
  number: z.string(),
  date: z.string(),
  amount: z.number(),
  paid: z.number(),
});
export const paymentSchema = z.object({
  id: z.string(),
  date: z.string(),
  reference: z.string(),
  amount: z.number(),
  kind: z.enum(["Advance", "Invoice payment"]),
});
export const amendmentSchema = z.object({
  id: z.string(),
  at: z.string(),
  userName: z.string(),
  reason: z.string(),
  changes: z.array(z.object({ field: z.string(), from: z.string(), to: z.string() })),
});
export type Amendment = z.infer<typeof amendmentSchema>;

export const salesOrderSchema = salesOrderFieldsSchema.extend({
  id: z.string(),
  number: z.string(),
  status: salesOrderStatusSchema,
  customerName: z.string(),
  salespersonName: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  confirmedAt: z.string().nullable(),
  version: z.number().int(),
  /** Minor units in the order currency. */
  advanceReceived: z.number(),
  holdNote: z.string().nullable(),
  closeReason: z.string().nullable(),
  productionRequests: z.array(productionRequestSchema),
  deliveries: z.array(deliverySchema),
  invoices: z.array(invoiceSchema),
  payments: z.array(paymentSchema),
  amendments: z.array(amendmentSchema),
  activity: z.array(activitySchema),
});
export type SalesOrder = z.infer<typeof salesOrderSchema>;

export const salesOrderListItemSchema = salesOrderSchema
  .pick({
    id: true, number: true, orderDate: true, deliveryDate: true, customerName: true, lpoNumber: true,
    projectName: true, salespersonId: true, salespersonName: true, currency: true, exchangeRate: true,
    status: true, quotationNumber: true,
  })
  .extend({
    grandTotal: z.number(),
    dispatchedPct: z.number(),
    /** e.g. "120/500 m", or "40% of 3 items" when units differ. */
    progressLabel: z.string(),
    delayed: z.boolean(),
    daysLate: z.number(),
  });
export type SalesOrderListItem = z.infer<typeof salesOrderListItemSchema>;

export const salesOrderListSchema = z.object({
  count: z.number(),
  next: z.string().nullable(),
  previous: z.string().nullable(),
  results: z.array(salesOrderListItemSchema),
  status_counts: z.record(z.string(), z.number()),
});
export type SalesOrderListResponse = z.infer<typeof salesOrderListSchema>;

export interface SalesOrderListParams {
  q: string;
  status: OrderStatusGroup | "all";
  sp: string;
  /** Which date the from/to range applies to. */
  dateBy: "order" | "delivery";
  from: string;
  to: string;
  delayed: boolean;
  cur: string;
  project: string;
  sort: string;
  page: number;
}

export const salesOrderSummarySchema = z.object({
  openValue: z.number(),
  openCount: z.number(),
  dispatchThisWeek: z.number(),
  delayed: z.number(),
  onHoldCredit: z.number(),
  onHoldAdvance: z.number(),
});
export type SalesOrderSummary = z.infer<typeof salesOrderSummarySchema>;

export const orderCustomerSchema = customerSchema.extend({
  type: z.enum(["government", "private"]),
  creditLimit: z.number(),
  outstanding: z.number(),
  overdue: z.number(),
  siteAddresses: z.array(z.string()),
});
export type OrderCustomer = z.infer<typeof orderCustomerSchema>;
export const salesOrderLookupsSchema = z.object({
  customers: z.array(orderCustomerSchema),
  items: z.array(catalogItemSchema),
  salespeople: z.array(z.object({ id: z.string(), name: z.string() })),
  exchangeRates: z.record(currencySchema, z.number()),
});
export type SalesOrderLookups = z.infer<typeof salesOrderLookupsSchema>;

export type ServerSalesOrderAction = "confirm" | "record_advance" | "release_hold" | "cancel" | "close_short";
export type SalesOrderAction = ServerSalesOrderAction | "edit" | "amend" | "print" | "create_dispatch";
