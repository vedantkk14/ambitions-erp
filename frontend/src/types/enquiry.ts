import { z } from "zod";

export const enquirySchema = z.object({
  id: z.number(),
  number: z.string(),
  name: z.string(),
  /** "+971 501234567" */
  mobile: z.string(),
  mobileCountryId: z.number(),
  mobileNational: z.string(),
  email: z.string(),
  sourceId: z.number(),
  sourceName: z.string(),
  requirements: z.string(),
  statusId: z.number(),
  statusName: z.string(),
  statusColor: z.string(),
  statusStage: z.string(),
  /** ISO with the Dubai offset, e.g. 2026-12-10T10:00:00+04:00 */
  followUpAt: z.string().nullable(),
  overdue: z.boolean(),
  overdueDays: z.number(),
  customerId: z.string().nullable(),
  customerName: z.string().nullable(),
  quotationCount: z.number(),
  assignedTo: z.string().nullable(),
  assignedToName: z.string().nullable(),
  /** AED minor units from the enquiry's live quotations. */
  proposedValue: z.number(),
  createdAt: z.string(),
  lastActivityAt: z.string(),
  version: z.number(),
});
export type Enquiry = z.infer<typeof enquirySchema>;

export const enquiryListSchema = z.object({
  count: z.number(),
  next: z.string().nullable(),
  previous: z.string().nullable(),
  results: z.array(enquirySchema),
  status_counts: z.record(z.string(), z.number()),
  total: z.number(),
  overdue_count: z.number(),
});
export type EnquiryList = z.infer<typeof enquiryListSchema>;

export const enquiryLookupsSchema = z.object({
  salespeople: z.array(z.object({ id: z.string(), name: z.string() })),
});

export const dashboardTrendSchema = z.object({
  /** ISO dates (30d) or YYYY-MM (6m). */
  labels: z.array(z.string()),
  new: z.array(z.number()),
  won: z.array(z.number()),
  lost: z.array(z.number()),
});
export const enquiryDashboardSchema = z.object({
  kpis: z.object({
    newThisMonth: z.number(), newSamePeriodLastMonth: z.number(), newChangePct: z.number().nullable(),
    open: z.number(), onHold: z.number(), overdue: z.number(), dueToday: z.number(), noFollowUp: z.number(),
    winRate: z.number().nullable(), wonCount: z.number(), decidedCount: z.number(),
    quotedRate: z.number().nullable(), quotedCount: z.number(), createdRecent: z.number(),
    pipelineValue: z.number(), wonValue: z.number(), windowDays: z.number(),
  }),
  trends: z.object({ "30d": dashboardTrendSchema, "6m": dashboardTrendSchema }),
  byStatus: z.array(z.object({ id: z.number(), name: z.string(), color: z.string(), stage: z.string(), count: z.number() })),
  bySource: z.array(z.object({ id: z.number(), name: z.string(), count: z.number() })),
  attention: z.array(enquirySchema),
});
export type EnquiryDashboard = z.infer<typeof enquiryDashboardSchema>;
export type TrendMetric = "new" | "won" | "lost";
export type TrendRange = "30d" | "6m";

export interface EnquiryListParams {
  q: string;
  status: string;
  source: string;
  followup: string;
  from: string;
  to: string;
  sort: string;
  page: number;
}

export interface EnquiryInput {
  name: string;
  mobile: string;
  mobileCountryId: number | null;
  email: string;
  sourceId: number;
  requirements: string;
  followUpAt: string | null;
}

export interface MobileCheck {
  mobileCountryId: number;
  mobileNational: string;
  mobile: string;
  duplicates: DuplicateEnquiry[];
}
export interface EnquiryOption { id: number; number: string; name: string; mobile: string; statusName: string; customerId: string | null }
export interface DuplicateEnquiry { id: number; number: string; name: string; status: string }
export interface ImportResult { created: number; skipped: { row: number; name: string; reason: string }[] }
