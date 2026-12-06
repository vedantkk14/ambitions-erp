import { z } from "zod";

export const dispatchStatuses = ["planned", "loaded", "in_transit", "delivered", "cancelled"] as const;
export const dispatchStatusSchema = z.enum(dispatchStatuses);
export type DispatchStatus = z.infer<typeof dispatchStatusSchema>;
export const dispatchStatusLabels: Record<DispatchStatus, string> = {
  planned: "Planned",
  loaded: "Loaded",
  in_transit: "In transit",
  delivered: "Delivered",
  cancelled: "Cancelled",
};
/** Dispatches that still need work from logistics. */
export const openDispatchStatuses: DispatchStatus[] = ["planned", "loaded", "in_transit"];

export const warehouses = ["Main FG store – DIP", "Yard B – Jebel Ali"] as const;
export const transporters = ["Own fleet", "Hired"] as const;

export const dispatchLineSchema = z.object({
  soLineId: z.string(),
  itemId: z.string().nullable(),
  description: z.string(),
  uom: z.string(),
  qty: z.number(),
  bundles: z.number().int().min(0),
  batchNo: z.string(),
});
export type DispatchLine = z.infer<typeof dispatchLineSchema>;

export const podLineSchema = z.object({ soLineId: z.string(), shortQty: z.number().min(0), damagedQty: z.number().min(0) });
export const podSchema = z.object({
  receiverName: z.string(),
  receivedAt: z.string(),
  /** Totals across lines; per-line detail is in lines. */
  shortQty: z.number(),
  damagedQty: z.number(),
  notes: z.string(),
  lines: z.array(podLineSchema),
});
export type ProofOfDelivery = z.infer<typeof podSchema>;

export const dispatchSchema = z.object({
  id: z.string(),
  dispatchNo: z.string(),
  salesOrderId: z.string(),
  salesOrderNumber: z.string(),
  customerName: z.string(),
  siteAddress: z.string(),
  plannedDate: z.string(),
  warehouse: z.string(),
  vehicleNo: z.string(),
  driverName: z.string(),
  driverPhone: z.string(),
  transporter: z.enum(transporters),
  lines: z.array(dispatchLineSchema),
  status: dispatchStatusSchema,
  deliveryNoteNo: z.string().nullable(),
  loadedAt: z.string().nullable(),
  pod: podSchema.nullable(),
  createdByName: z.string(),
  createdAt: z.string(),
  version: z.number().int(),
});
export type Dispatch = z.infer<typeof dispatchSchema>;

const qty3 = z
  .number({ invalid_type_error: "Enter a quantity." })
  .min(0, "Can't be negative.")
  .refine((v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, "Use up to 3 decimals.");

export const dispatchFormSchema = z.object({
  plannedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date."),
  warehouse: z.enum(warehouses),
  vehicleNo: z.string().trim(),
  driverName: z.string().trim(),
  driverPhone: z.string().trim(),
  transporter: z.enum(transporters),
  lines: z.array(
    z.object({
      soLineId: z.string(),
      qty: qty3,
      bundles: z.number({ invalid_type_error: "Enter bundles, or 0." }).int("Whole bundles only.").min(0),
      batchNo: z.string().trim(),
    }),
  ),
});
export type DispatchForm = z.infer<typeof dispatchFormSchema>;

/** One order line as the Create dispatch sheet sees it. */
export interface DispatchPlanLine {
  soLineId: string;
  itemId: string | null;
  description: string;
  uom: string;
  ordered: number;
  dispatched: number;
  /** Held by other dispatches that are still Planned. */
  planned: number;
  balance: number;
  /** QC-approved FG that can go on this dispatch; null when not stocked (services). */
  stock: number | null;
  max: number;
}
export interface DispatchPlan {
  orderId: string;
  orderNumber: string;
  orderVersion: number;
  customerName: string;
  siteAddress: string;
  blockedReason: string | null;
  lines: DispatchPlanLine[];
}

export interface DispatchListParams {
  status: DispatchStatus | "open" | "all";
  warehouse: string;
  from: string;
  to: string;
  orderId?: string;
}
