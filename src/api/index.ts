import { z } from "zod";
import * as mock from "./mock-data";
import {
  summarySchema,
  cashSchema,
  yearSchema,
  funnelSchema,
  ordersSchema,
  notificationSchema,
  paymentSchema,
  moduleSchema,
  newOrderSchema,
  type ApiResponse,
  type NewOrder,
  type Module,
} from "../types";

// Replace only these functions with authenticated Django REST requests.
async function response<S extends z.ZodTypeAny>(
  schema: S,
  data: unknown,
): Promise<ApiResponse<z.infer<S>>> {
  await new Promise((resolve) => setTimeout(resolve, 350));
  return {
    data: schema.parse(data),
    meta: { updated_at: new Date().toISOString(), source: "mock" },
  };
}
export const getDashboardSummary = () => response(summarySchema, mock.summary);
export const getCashFlow = () => response(cashSchema, mock.cash);
export const getYearPerformance = () => response(yearSchema, mock.year);
export const getSalesFunnel = () => response(funnelSchema, mock.funnel);
export const getProductionOrders = () => response(ordersSchema, mock.orders);
export const getNotifications = () =>
  response(notificationSchema, mock.notifications);
export const getPayments = () => response(paymentSchema, mock.payments);
export const getModuleOverview = (module: Exclude<Module, "Dashboard">) =>
  response(moduleSchema, mock.modules[module]);
export async function createProductionOrder(input: NewOrder) {
  const parsed = newOrderSchema.parse(input);
  const id = `WO-${2052 + mock.orders.length - 5}`;
  const order = ordersSchema.element.parse({
    ...parsed,
    id,
    initials: parsed.client
      .split(" ")
      .map((s) => s[0])
      .slice(0, 2)
      .join("")
      .toUpperCase(),
    status: "In production",
  });
  await new Promise((resolve) => setTimeout(resolve, 450));
  mock.orders.unshift(order);
  mock.modules.Manufacturing.rows.unshift({
    id: order.id,
    name: order.client,
    detail: order.product,
    value: order.quantity,
    status: order.status,
  });
  return {
    data: order,
    meta: { updated_at: new Date().toISOString(), source: "mock" as const },
  };
}
