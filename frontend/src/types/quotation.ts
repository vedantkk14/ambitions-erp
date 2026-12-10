import { z } from "zod";

export const quotationStatuses = [
  "draft",
  "pending_approval",
  "approved",
  "sent",
  "won",
  "lost",
  "expired",
] as const;
export const quotationStatusSchema = z.enum(quotationStatuses);
export type QuotationStatus = z.infer<typeof quotationStatusSchema>;
export const statusLabels: Record<QuotationStatus, string> = {
  draft: "Draft",
  pending_approval: "Pending approval",
  approved: "Approved",
  sent: "Sent",
  won: "Won",
  lost: "Lost",
  expired: "Expired",
};

/** ISO code; the choices come from the Currency master. */
export const currencySchema = z.string().length(3);
export type Currency = z.infer<typeof currencySchema>;
export const priceBases = ["Ex-works", "Delivered", "Supply & Install"] as const;
export const lineSections = ["Supply", "Installation"] as const;
export const lostReasons = [
  "Price",
  "Timeline",
  "Competitor",
  "Spec mismatch",
  "Other",
] as const;
export type LostReason = (typeof lostReasons)[number];

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.");
const decimals = (places: number) => (value: number) =>
  Math.abs(value * 10 ** places - Math.round(value * 10 ** places)) < 1e-6;

export const contactSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  phone: z.string(),
});
export const customerSchema = z.object({
  id: z.string(),
  name: z.string(),
  country: z.string(),
  city: z.string(),
  trn: z.string().nullable(),
  paymentTerms: z.string(),
  status: z.enum(["active", "on_hold", "blocked"]),
  contacts: z.array(contactSchema),
});
export type Customer = z.infer<typeof customerSchema>;

export const catalogItemSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  specification: z.string(),
  uom: z.string(),
  isStocked: z.boolean().optional(),
  baseUom: z.string().optional(),
  salesToBaseFactor: z.number().nullable().optional(),
  /** Master-data ids (see src/masters/adapters.ts). */
  itemTypeId: z.number().nullish(),
  materialTypeId: z.number().nullish(),
  baseUomId: z.number().nullish(),
  salesUomId: z.number().nullish(),
  storageConditionId: z.number().nullish(),
  /** AED, major units. */
  unitPrice: z.number(),
  unitCost: z.number(),
});
export type CatalogItem = z.infer<typeof catalogItemSchema>;

export const quotationLineSchema = z.object({
  id: z.string(),
  itemId: z.string().nullable(),
  description: z.string().trim().min(1, "Choose an item."),
  specification: z.string(),
  section: z.enum(lineSections).nullable(),
  /** Display symbol of the UOM master; `uomId` is the reference. */
  uom: z.string().trim().min(1, "Choose a unit."),
  uomId: z.number().nullish(),
  qty: z
    .number({ error: "Enter a quantity." })
    .gt(0, "Quantity must be more than 0.")
    .refine(decimals(3), "Use up to 3 decimals."),
  unitPrice: z
    .number({ error: "Enter a price." })
    .min(0, "Price can't be negative.")
    .refine(decimals(2), "Use up to 2 decimals."),
  discountPct: z
    .number({ error: "Enter a discount." })
    .min(0, "Use 0–100%.")
    .max(100, "Use 0–100%."),
  vatPct: z
    .number({ error: "Enter VAT." })
    .min(0, "Use 0–100%.")
    .max(100, "Use 0–100%."),
  unitCost: z
    .number({ error: "Enter a cost." })
    .min(0, "Cost can't be negative."),
});
export type QuotationLine = z.infer<typeof quotationLineSchema>;

export const attachmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  size: z.number(),
});

export const quotationFieldsSchema = z.object({
  customerId: z.string().min(1, "Choose a customer."),
  contactId: z.string().nullable(),
  projectName: z.string().trim(),
  siteLocation: z.string().trim(),
  enquiryRef: z.string().trim(),
  enquiryId: z.number().nullish(),
  sectorId: z.number().nullish(),
  jobTypeId: z.number().nullish(),
  scopeOfWorkId: z.number().nullish(),
  issuingLocationId: z.number().nullish(),
  siteCountryId: z.number().nullish(),
  siteStateId: z.number().nullish(),
  salespersonId: z.string().min(1, "Choose a salesperson."),
  date: dateString,
  validUntil: dateString,
  currency: currencySchema,
  exchangeRate: z
    .number({ error: "Enter an exchange rate." })
    .gt(0, "Exchange rate must be more than 0."),
  priceBasis: z.enum(priceBases),
  paymentTerms: z.string().trim(),
  deliveryPeriod: z.string().trim(),
  useSections: z.boolean(),
  lines: z.array(quotationLineSchema).min(1, "Add at least one line."),
  termsTemplate: z.string(),
  terms: z.string(),
  notes: z.string(),
  attachments: z.array(attachmentSchema),
});
export const quotationFormSchema = quotationFieldsSchema.superRefine(
  (value, ctx) => {
    if (value.validUntil < value.date)
      ctx.addIssue({
        code: "custom",
        path: ["validUntil"],
        message: "Valid until must be on or after the quote date.",
      });
  },
);
export type QuotationForm = z.infer<typeof quotationFieldsSchema>;

export const activitySchema = z.object({
  id: z.string(),
  at: z.string(),
  userName: z.string(),
  action: z.string(),
  note: z.string().optional(),
});
export type QuotationActivity = z.infer<typeof activitySchema>;

export const quotationSchema = quotationFieldsSchema.extend({
  id: z.string(),
  number: z.string(),
  revision: z.number().int(),
  status: quotationStatusSchema,
  customerName: z.string(),
  salespersonName: z.string(),
  createdBy: z.string(),
  createdByName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number().int(),
  supersededBy: z.string().nullable(),
  lostReason: z
    .object({ reason: z.enum(lostReasons), note: z.string() })
    .nullable(),
  salesOrderRef: z.string().nullable(),
  salesOrderId: z.string().nullable(),
  activity: z.array(activitySchema),
});
export type Quotation = z.infer<typeof quotationSchema>;

export const quotationListItemSchema = quotationSchema
  .pick({
    id: true,
    number: true,
    revision: true,
    date: true,
    validUntil: true,
    customerName: true,
    projectName: true,
    salespersonId: true,
    salespersonName: true,
    currency: true,
    exchangeRate: true,
    status: true,
    salesOrderRef: true,
  })
  .extend({ grandTotal: z.number() });
export type QuotationListItem = z.infer<typeof quotationListItemSchema>;

/** Django REST style page plus per-status counts for the tabs. */
export const quotationListSchema = z.object({
  count: z.number(),
  next: z.string().nullable(),
  previous: z.string().nullable(),
  results: z.array(quotationListItemSchema),
  status_counts: z.record(z.string(), z.number()),
});
export type QuotationListResponse = z.infer<typeof quotationListSchema>;

export interface QuotationListParams {
  q: string;
  status: QuotationStatus | "all";
  sp: string;
  from: string;
  to: string;
  cur: Currency | "";
  sort: string;
  page: number;
}

export const quotationSummarySchema = z.object({
  openValue: z.number(),
  openCount: z.number(),
  pendingApproval: z.number(),
  winRate: z.number().nullable(),
  wonCount: z.number(),
  decidedCount: z.number(),
  expiringSoon: z.number(),
});
export type QuotationSummary = z.infer<typeof quotationSummarySchema>;

export const quotationRevisionSchema = z.object({
  id: z.string(),
  revision: z.number(),
  status: quotationStatusSchema,
  date: z.string(),
  currency: currencySchema,
  grandTotal: z.number(),
  createdAt: z.string(),
  createdByName: z.string(),
  isCurrent: z.boolean(),
});
export type QuotationRevision = z.infer<typeof quotationRevisionSchema>;

export const quotationLookupsSchema = z.object({
  customers: z.array(customerSchema),
  items: z.array(catalogItemSchema),
  termsTemplates: z.array(
    z.object({ id: z.string(), name: z.string(), body: z.string() }),
  ),
  salespeople: z.array(z.object({ id: z.string(), name: z.string() })),
  exchangeRates: z.record(currencySchema, z.number()),
});
export type QuotationLookups = z.infer<typeof quotationLookupsSchema>;

export type ServerQuotationAction =
  | "submit"
  | "approve"
  | "reject"
  | "send"
  | "won"
  | "lost"
  | "revise"
  | "duplicate"
  | "convert";
export type QuotationAction = ServerQuotationAction | "edit" | "print";
