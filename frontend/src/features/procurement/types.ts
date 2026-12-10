import { z } from "zod";
import { isValidTrn } from "./lib/calc";

/* ---------- Shared ---------- */
// Codes come from the backend masters (see `useLookups`), so these are open strings.
export const currencySchema = z.string().min(3);
export const uomSchema = z.string().min(1);
export type Uom = z.infer<typeof uomSchema>;

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export const auditEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  by: z.string(),
  action: z.string(),
  note: z.string().optional(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const attachmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  size: z.number(),
  type: z.string(),
  uploadedAt: z.string(),
  uploadedBy: z.string(),
  url: z.string().optional(),
});
export type Attachment = z.infer<typeof attachmentSchema>;

/* ---------- Users & permissions ---------- */
export const roleSchema = z.enum(["admin", "proc_manager", "buyer", "viewer", "director", "prod_manager", "supervisor"]);
export type Role = z.infer<typeof roleSchema>;
export const permissionSchema = z.enum([
  "purchase_requisition.view", "purchase_requisition.create",
  "purchase_requisition.approve", "purchase_requisition.approve_unlimited", "rfq.view", "rfq.create",
  "supplier.view", "supplier.edit", "supplier.status", "supplier.bank", "price.view", "mapping.edit",
  // Inventory: stock value columns/KPIs, and the Import Inventory page.
  "inventory.value", "inventory.import", "inventory.lock",
  // Production dashboard: machine-level detail (board, timelines, WO list) and cost/value fields.
  "production.machines", "production.cost",
]);
export type Permission = z.infer<typeof permissionSchema>;
export const meSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: z.string(),
  permissions: z.array(z.string()),
  /** Supervisors: own line/shift — the production dashboard's default filters. */
  lineId: z.string().optional(),
  shift: z.enum(["day", "night"]).optional(),
});
export type Me = z.infer<typeof meSchema>;

/* ---------- Items ---------- */
export const itemCategorySchema = z.string().min(1);
export type ItemCategory = z.infer<typeof itemCategorySchema>;
export const itemSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  spec: z.string(),
  category: itemCategorySchema,
  baseUom: uomSchema,
  onHand: z.number(),
  available: z.number(),
  onOrder: z.number(),
  minStock: z.number(),
});
export type Item = z.infer<typeof itemSchema>;

/* ---------- Suppliers ---------- */
export const supplierStatusSchema = z.enum(["Active", "On hold", "Blacklisted"]);
export type SupplierStatus = z.infer<typeof supplierStatusSchema>;
export const supplierTypeSchema = z.enum(["Manufacturer", "Trader", "Distributor", "Service provider"]);
export const paymentTermsSchema = z.enum(["Advance", "Net 30", "Net 45", "Net 60", "Net 90", "LC at sight", "LC 90 days"]);
export const supplierDocTypeSchema = z.enum(["ISO 9001", "ISO 14001", "ISO 45001", "Trade licence", "VAT certificate", "Mill certificate", "Other"]);

export const contactSchema = z.object({
  id: z.string(),
  name: z.string().trim().min(2, "v.required"),
  role: z.string().trim().optional().default(""),
  email: z.string().trim().email("v.email").or(z.literal("")),
  phone: z.string().trim().regex(/^[+\d][\d\s-]{6,}$/, "v.phone").or(z.literal("")),
  primary: z.boolean(),
});
export type Contact = z.infer<typeof contactSchema>;

export const supplierDocSchema = z.object({
  id: z.string(),
  type: supplierDocTypeSchema,
  number: z.string().trim().min(1, "v.required"),
  expiry: z.string().min(10, "v.required"),
  fileName: z.string().optional().default(""),
});
export type SupplierDoc = z.infer<typeof supplierDocSchema>;

export const bankSchema = z.object({
  bankName: z.string().trim(),
  accountName: z.string().trim(),
  iban: z.string().trim().regex(/^([A-Z]{2}\d{2}[A-Z0-9]{10,30})?$/, "v.iban"),
  swift: z.string().trim().regex(/^([A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?)?$/, "v.swift"),
});
export type Bank = z.infer<typeof bankSchema>;

export const supplierFormSchema = z
  .object({
    name: z.string().trim().min(2, "v.required"),
    type: supplierTypeSchema,
    categories: z.array(itemCategorySchema).min(1, "v.atLeastOne"),
    country: z.string().trim().min(2, "v.required"),
    city: z.string().trim().optional().default(""),
    address: z.string().trim().optional().default(""),
    trn: z.string().trim().refine((v) => v === "" || isValidTrn(v), "v.trn"),
    tradeLicenceNo: z.string().trim().optional().default(""),
    tradeLicenceExpiry: z.string().optional().default(""),
    currency: currencySchema,
    paymentTerms: paymentTermsSchema,
    leadTimeDays: z.coerce.number().int("v.integer").min(0, "v.min0").max(365, "v.max365"),
    status: supplierStatusSchema,
    statusReason: z.string().trim().optional().default(""),
    contacts: z.array(contactSchema),
    documents: z.array(supplierDocSchema),
    bank: bankSchema.optional(),
    version: z.number().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.status !== "Active" && !v.statusReason) ctx.addIssue({ code: "custom", path: ["statusReason"], message: "v.reasonRequired" });
    if (v.country === "United Arab Emirates" && !v.trn) ctx.addIssue({ code: "custom", path: ["trn"], message: "v.trnUae" });
    if (v.contacts.filter((c) => c.primary).length > 1) ctx.addIssue({ code: "custom", path: ["contacts"], message: "v.onePrimary" });
  });
export type SupplierFormValues = z.input<typeof supplierFormSchema>;
export type SupplierPayload = z.output<typeof supplierFormSchema>;

export interface SupplierPerformance {
  onTimePct: number;
  rejectionPct: number;
  avgLeadDays: number;
  poHistory: { code: string; date: string; valueMinor: number; currency: z.infer<typeof currencySchema>; status: string }[];
}

export type Supplier = Omit<SupplierPayload, "bank"> & {
  id: string;
  code: string;
  version: number;
  /** Absent when the user lacks `supplier.bank`. */
  bank?: Bank;
  bankHidden?: boolean;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  performance: SupplierPerformance;
  activity: AuditEntry[];
  attachments: Attachment[];
  /** Server-computed: earliest doc expiry flag. */
  docAlert: "expired" | "expiring" | null;
};

/* ---------- Item–supplier mapping ---------- */
export const mappingFormSchema = z.object({
  itemId: z.string().min(1, "v.required"),
  supplierId: z.string().min(1, "v.required"),
  supplierItemCode: z.string().trim().optional().default(""),
  purchaseUom: uomSchema,
  conversion: z.coerce.number().gt(0, "v.gt0"),
  lastPriceMinor: z.coerce.number().int().min(0, "v.min0"),
  currency: currencySchema,
  moq: z.coerce.number().min(0, "v.min0"),
  leadTimeDays: z.coerce.number().int("v.integer").min(0, "v.min0"),
  validTill: z.string().optional().default(""),
  preferred: z.boolean(),
  version: z.number().optional(),
});
export type MappingFormValues = z.input<typeof mappingFormSchema>;
export type MappingPayload = z.output<typeof mappingFormSchema>;

export type Mapping = Omit<MappingPayload, "lastPriceMinor"> & {
  id: string;
  version: number;
  itemCode: string;
  itemName: string;
  baseUom: Uom;
  supplierCode: string;
  supplierName: string;
  supplierStatus: SupplierStatus;
  /** Hidden (null) without `price.view`. */
  lastPriceMinor: number | null;
  expired: boolean;
  updatedAt: string;
  activity: AuditEntry[];
};

/* ---------- Dashboard (computed from suppliers + mappings) ---------- */
export interface ProcurementDashboard {
  kpis: { activeSuppliers: number; inactiveSuppliers: number; docAlerts: number; mappings: number; expiredPrices: number; unmappedItems: number };
  expiringDocs: { supplierId: string; supplier: string; docType: string; expiry: string; days: number }[];
  expiredPrices: { id: string; itemCode: string; itemName: string; supplierName: string; validTill: string; days: number }[];
  unmappedItems: { id: string; code: string; name: string; available: number; baseUom: Uom }[];
  suppliersByCategory: { category: string; count: number }[];
}
