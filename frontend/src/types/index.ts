import { z } from "zod";

export const eventSchema = z.object({
  id: z.string(),
  time: z.string(),
  position: z.number(),
  title: z.string(),
  detail: z.string(),
  color: z.enum(["green", "blue", "orange", "gray"]),
});
export const kpiSchema = z.object({
  id: z.string(),
  label: z.string(),
  value: z.string(),
  caption: z.string(),
  description: z.string(),
  /** Label of the page the metric opens, and its hash route. */
  module: z.string(),
  route: z.string().optional(),
  variant: z.enum(["dark", "blue", "default"]),
  trend: z.enum(["positive", "warning", "neutral"]),
  points: z.array(z.object({ value: z.number() })),
});
export const summarySchema = z.object({
  user: z.string(),
  floor: z.number(),
  onTrack: z.number(),
  behind: z.number(),
  dispatches: z.number(),
  quotations: z.number(),
  summary: z.string(),
  kpis: z.array(kpiSchema),
  events: z.array(eventSchema),
});
export const cashSchema = z.object({
  balance: z.number(),
  change: z.number(),
  series: z.array(
    z.object({ date: z.string(), incoming: z.number(), outgoing: z.number() }),
  ),
});
export const yearSchema = z.object({
  year: z.string(),
  revenue: z.number(),
  growth: z.string(),
  units: z.number(),
  series: z.array(
    z.object({
      month: z.string(),
      revenue: z.number(),
      cost: z.number(),
      units: z.number(),
      target: z.number(),
    }),
  ),
});
export const funnelSchema = z.object({
  stages: z.array(
    z.object({
      stage: z.string(),
      unit: z.string(),
      count: z.number(),
      value: z.number(),
      percent: z.number(),
      color: z.string(),
      route: z.string(),
    }),
  ),
  winRate: z.number().nullable(),
  won: z.number(),
  decided: z.number(),
  windowDays: z.number(),
});
export const orderSchema = z.object({
  id: z.string(),
  workOrderId: z.number(),
  client: z.string(),
  initials: z.string(),
  product: z.string(),
  quantity: z.string(),
  due: z.string(),
  status: z.enum(["Planned", "In production", "On hold", "Completed", "Delayed"]),
  reasons: z.array(z.string()),
  /** Customer order or production request the work order was raised for. */
  source: z.string(),
  sourceHref: z.string(),
});
export const ordersSchema = z.array(orderSchema);
export const notificationSchema = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    detail: z.string(),
    time: z.string(),
    type: z.enum(["warning", "success", "info"]),
    href: z.string(),
  }),
);
export type DashboardSummary = z.infer<typeof summarySchema>;
export type Kpi = z.infer<typeof kpiSchema>;
export type OperationEvent = z.infer<typeof eventSchema>;
export type CashFlow = z.infer<typeof cashSchema>;
export type YearPerformance = z.infer<typeof yearSchema>;
export type Funnel = z.infer<typeof funnelSchema>;
export type ProductionOrder = z.infer<typeof orderSchema>;
export type Notification = z.infer<typeof notificationSchema>[number];
export type Module =
  | "Dashboard"
  | "Sales"
  | "Manufacturing"
  | "Stock"
  | "Accounting"
  | "HR"
  | "Reporting";
export interface ApiResponse<T> {
  data: T;
  meta: { updated_at: string; source: "mock" | "live" };
}
/** Header "+" quick create: a make-to-stock production request. */
export const newProductionRequestSchema = z.object({
  item: z.number({ error: "Choose an item." }).positive("Choose an item."),
  uom: z.number({ error: "This item has no base UOM." }).positive("This item has no base UOM."),
  qty: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,4})?$/, "Enter a quantity, e.g. 120 or 12.5.")
    .refine((v) => Number(v) > 0, "Quantity must be more than zero."),
  requiredBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a required-by date."),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]),
  notes: z.string().trim().max(500, "Keep notes under 500 characters."),
});
export type NewProductionRequest = z.infer<typeof newProductionRequestSchema>;
export const paymentSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    reference: z.string(),
    amount: z.number(),
    direction: z.enum(["in", "out"]),
    date: z.string(),
    status: z.string(),
    href: z.string(),
  }),
);
export type Payment = z.infer<typeof paymentSchema>[number];
export const moduleSchema = z.object({
  description: z.string(),
  metrics: z.array(
    z.object({ label: z.string(), value: z.string(), detail: z.string() }),
  ),
  columns: z.array(z.string()),
  rows: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      detail: z.string(),
      value: z.string(),
      status: z.string(),
    }),
  ),
});
export type ModuleOverview = z.infer<typeof moduleSchema>;
