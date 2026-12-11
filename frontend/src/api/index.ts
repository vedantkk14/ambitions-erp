import { z } from "zod";
import * as mock from "./mock-data";
import * as live from "./dashboard";
import {
  summarySchema,
  cashSchema,
  yearSchema,
  funnelSchema,
  ordersSchema,
  notificationSchema,
  paymentSchema,
  moduleSchema,
  newProductionRequestSchema,
  type ApiResponse,
  type NewProductionRequest,
  type Module,
} from "../types";

async function liveResponse<S extends z.ZodTypeAny>(schema: S, load: () => Promise<unknown>): Promise<ApiResponse<z.infer<S>>> {
  return { data: schema.parse(await load()), meta: { updated_at: new Date().toISOString(), source: "live" } };
}

// Main Dashboard + header pop-ups: aggregated from the real module APIs (see ./dashboard.ts).
export const getDashboardSummary = () => liveResponse(summarySchema, live.loadSummary);
export const getCashFlow = () => liveResponse(cashSchema, live.loadCashFlow);
export const getYearPerformance = () => liveResponse(yearSchema, live.loadYearPerformance);
export const getSalesFunnel = () => liveResponse(funnelSchema, live.loadSalesFunnel);
export const getProductionOrders = () => liveResponse(ordersSchema, live.loadProductionOrders);
export const getNotifications = () => liveResponse(notificationSchema, live.loadNotifications);
export const getPayments = () => liveResponse(paymentSchema, live.loadPayments);
export const getItemOptions = live.loadItemOptions;
export const refreshDashboard = live.clearDashboardCache;
export const createProductionRequest = (input: NewProductionRequest) =>
  live.createProductionRequest(newProductionRequestSchema.parse(input));

// Legacy module overview pages still use sample data; they aren't linked from the dashboard.
export async function getModuleOverview(module: Exclude<Module, "Dashboard">): Promise<ApiResponse<z.infer<typeof moduleSchema>>> {
  return { data: moduleSchema.parse(mock.modules[module]), meta: { updated_at: new Date().toISOString(), source: "mock" } };
}
