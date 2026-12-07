import {
  Tags, Layers, Thermometer, Ruler, ListChecks, BriefcaseBusiness, ListTodo, Wrench,
  type LucideIcon,
} from "lucide-react";

export type MasterKey =
  | "item-types" | "material-types" | "storage-conditions" | "uoms"
  | "enquiry-statuses" | "enquiry-sectors" | "scopes-of-work" | "job-types";
export type MasterModule = "catalog" | "sales";

export interface ExtraField {
  name: string;
  label: string;
  type: "text" | "textarea" | "bool" | "select" | "color" | "number";
  options?: { value: string; label: string }[];
  required?: boolean;
  min?: number;
  max?: number;
  default?: string | number | boolean;
  help?: string;
}
export interface ExtraColumn {
  field: string;
  label: string;
  render?: "text" | "bool" | "color" | "option";
  /** Hide below the `lg` breakpoint. */
  wide?: boolean;
}
export interface MasterConfig {
  key: MasterKey;
  module: MasterModule;
  label: string;
  singular: string;
  icon: LucideIcon;
  section: string;
  description: string;
  /** Fields whose value cannot change on a system record besides `code`. */
  protectedFields?: string[];
  extraFields: ExtraField[];
  extraColumns: ExtraColumn[];
}

const yesNo = (name: string, label: string, def = false, help?: string): ExtraField => ({ name, label, type: "bool", default: def, help });

export const masterRegistry: Record<MasterKey, MasterConfig> = {
  "item-types": {
    key: "item-types", module: "catalog", label: "Item Types", singular: "item type", icon: Tags,
    section: "Material & Inventory Masters",
    description: "Item classifications used across inventory, purchasing, sales and production.",
    extraFields: [
      yesNo("is_stocked", "Stocked item", true, "Tracked in inventory."),
      yesNo("can_purchase", "Can be purchased", true),
      yesNo("can_sell", "Can be sold", false, "Only these appear in sales item pickers."),
      yesNo("can_produce", "Can be produced", false),
    ],
    extraColumns: [
      { field: "is_stocked", label: "Stocked", render: "bool", wide: true },
      { field: "can_purchase", label: "Buy", render: "bool", wide: true },
      { field: "can_sell", label: "Sell", render: "bool", wide: true },
      { field: "can_produce", label: "Make", render: "bool", wide: true },
    ],
  },
  "material-types": {
    key: "material-types", module: "catalog", label: "Material Types", singular: "material type", icon: Layers,
    section: "Material & Inventory Masters",
    description: "Material classifications used across inventory, procurement and production.",
    extraFields: [], extraColumns: [],
  },
  "storage-conditions": {
    key: "storage-conditions", module: "catalog", label: "Storage Conditions", singular: "storage condition", icon: Thermometer,
    section: "Material & Inventory Masters",
    description: "Storage and handling requirements for inventory materials.",
    extraFields: [{ name: "handling_notes", label: "Handling notes", type: "textarea", help: "Printed on delivery notes." }],
    extraColumns: [{ field: "handling_notes", label: "Handling notes", render: "text", wide: true }],
  },
  uoms: {
    key: "uoms", module: "catalog", label: "Units of Measurement", singular: "unit", icon: Ruler,
    section: "Material & Inventory Masters",
    description: "Standard measurement units and the conversions between them.",
    extraFields: [
      { name: "symbol", label: "Symbol", type: "text", required: true },
      {
        name: "category", label: "Category", type: "select", required: true, default: "count",
        options: ["weight", "length", "area", "volume", "count"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })),
      },
      { name: "decimals", label: "Decimal places", type: "number", min: 0, max: 4, default: 2, required: true },
    ],
    extraColumns: [
      { field: "symbol", label: "Symbol", render: "text" },
      { field: "category", label: "Category", render: "option", wide: true },
      { field: "decimals", label: "Decimals", render: "text", wide: true },
    ],
  },
  "enquiry-statuses": {
    key: "enquiry-statuses", module: "sales", label: "Enquiry Statuses", singular: "enquiry status", icon: ListChecks,
    section: "CRM & Sales Masters",
    description: "The stages an enquiry moves through. Won and lost logic uses the stage, never the name.",
    protectedFields: ["stage"],
    extraFields: [
      {
        name: "stage", label: "Stage", type: "select", required: true, default: "open",
        options: [
          { value: "open", label: "Open" }, { value: "won", label: "Won" },
          { value: "lost", label: "Lost" }, { value: "on_hold", label: "On hold" },
        ],
      },
      { name: "color", label: "Colour", type: "color", default: "#6B7280" },
    ],
    extraColumns: [
      { field: "color", label: "Colour", render: "color" },
      { field: "stage", label: "Stage", render: "option" },
    ],
  },
  "enquiry-sectors": {
    key: "enquiry-sectors", module: "sales", label: "Enquiry Sectors", singular: "sector", icon: BriefcaseBusiness,
    section: "CRM & Sales Masters", description: "Market sectors enquiries and projects are grouped by.",
    extraFields: [], extraColumns: [],
  },
  "scopes-of-work": {
    key: "scopes-of-work", module: "sales", label: "Scope of Work", singular: "scope of work", icon: ListTodo,
    section: "CRM & Sales Masters", description: "What a job includes: supply, delivery and installation.",
    extraFields: [
      yesNo("includes_supply", "Includes supply", true),
      yesNo("includes_delivery", "Includes delivery"),
      yesNo("includes_installation", "Includes installation"),
    ],
    extraColumns: [
      { field: "includes_supply", label: "Supply", render: "bool", wide: true },
      { field: "includes_delivery", label: "Delivery", render: "bool", wide: true },
      { field: "includes_installation", label: "Install", render: "bool", wide: true },
    ],
  },
  "job-types": {
    key: "job-types", module: "sales", label: "Job Types", singular: "job type", icon: Wrench,
    section: "CRM & Sales Masters", description: "Product and work categories used on enquiries, quotations and orders.",
    extraFields: [], extraColumns: [],
  },
};

export const masterKeys = Object.keys(masterRegistry) as MasterKey[];
export const isMasterKey = (value: string): value is MasterKey => value in masterRegistry;
export const masterPath = (key: MasterKey) => `masters/${key}`;
