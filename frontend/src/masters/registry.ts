import {
  Tags, Layers, Thermometer, Ruler, ListChecks, BriefcaseBusiness, ListTodo, Wrench, Globe, Map as MapIcon, Banknote, MapPin, Megaphone,
  type LucideIcon,
} from "lucide-react";

export type MasterKey =
  | "item-types" | "material-types" | "storage-conditions" | "uoms"
  | "enquiry-statuses" | "enquiry-sources" | "enquiry-sectors" | "scopes-of-work" | "job-types"
  | "countries" | "states" | "currencies" | "locations";
export type MasterModule = "catalog" | "sales" | "core";

export interface ExtraField {
  name: string;
  label: string;
  type: "text" | "textarea" | "bool" | "select" | "color" | "number" | "decimal" | "ref";
  /** For `ref`: the master to pick from. */
  ref?: MasterKey;
  /** For `ref`: only offer records whose `field` matches this form's value of `field`. */
  parent?: string;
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
  render?: "text" | "bool" | "color" | "option" | "ref";
  ref?: MasterKey;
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
  nameLabel?: string;
  /** Wide tables scroll sideways. */
  scroll?: boolean;
  extraFields: ExtraField[];
  extraColumns: ExtraColumn[];
}

const text = (name: string, label: string): ExtraField => ({ name, label, type: "text" });
const column = (field: string, label: string): ExtraColumn => ({ field, label, render: "text" });
const refColumn = (field: string, label: string, ref: MasterKey): ExtraColumn => ({ field, label, render: "ref", ref });
const GEOGRAPHY = "Country, Location & Currency";

const locationFields: ExtraField[] = [
  {
    name: "location_type", label: "Location type", type: "select", required: true, default: "ORGANISATION",
    options: [
      { value: "ORGANISATION", label: "ORGANISATION" }, { value: "STORE", label: "STORE" },
      { value: "WAREHOUSE", label: "WAREHOUSE" },
    ],
  },
  text("warehouse_name", "Store / warehouse name"),
  text("contact_number", "Contact number"),
  text("contact_number_2", "Contact number 2"),
  text("email", "Email"),
  text("fax", "FAX"),
  { name: "country", label: "Country", type: "ref", ref: "countries" },
  { name: "state", label: "State/County", type: "ref", ref: "states", parent: "country" },
  text("division", "Division"),
  text("address_line1", "Address line"),
  text("address_line2", "Address line 2"),
  text("address_line3", "Address line 3"),
  text("po_box", "PO box no."),
  text("postal_code", "Postal code"),
  text("company_name", "Company name"),
  { name: "location_number", label: "Location number", type: "number", min: 0, max: 999999, default: 0, required: true },
];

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
  "enquiry-sources": {
    key: "enquiry-sources", module: "sales", label: "Enquiry Sources", singular: "enquiry source", icon: Megaphone,
    section: "CRM & Sales Masters", description: "Where client enquiries come from: website, referral, walk-in and so on.",
    extraFields: [], extraColumns: [],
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
  countries: {
    key: "countries", module: "core", label: "Country", singular: "country", icon: Globe,
    section: GEOGRAPHY, nameLabel: "Country", description: "Countries used for sites, addresses and locations.",
    extraFields: [
      text("capital", "Capital"), text("dial_code", "Dialling code"), text("internet_code", "Internet code"),
      { name: "currency", label: "Currency", type: "ref", ref: "currencies" },
    ],
    extraColumns: [
      column("capital", "Capital"), column("dial_code", "Dialling code"), column("internet_code", "Internet code"),
      refColumn("currency", "Currency", "currencies"),
    ],
  },
  states: {
    key: "states", module: "core", label: "State/County", singular: "state/county", icon: MapIcon,
    section: GEOGRAPHY, nameLabel: "State/County", description: "States and counties of each country.",
    extraFields: [{ name: "country", label: "Country", type: "ref", ref: "countries", required: true }],
    extraColumns: [refColumn("country", "Country", "countries")],
  },
  currencies: {
    key: "currencies", module: "core", label: "Currency", singular: "currency", icon: Banknote,
    section: GEOGRAPHY, nameLabel: "Currency name",
    description: "Currencies quotations can be written in, with their value in AED. Use the 3-letter ISO code.",
    extraFields: [
      text("symbol", "Symbol"),
      { name: "rate_to_aed", label: "AED per 1 unit", type: "decimal", required: true, help: "e.g. 3.6725 for USD." },
    ],
    extraColumns: [column("symbol", "Symbol"), column("rate_to_aed", "AED per 1 unit")],
  },
  locations: {
    key: "locations", module: "core", label: "Location", singular: "location", icon: MapPin,
    section: GEOGRAPHY, nameLabel: "Location name", scroll: true,
    description: "Company offices, stores and warehouses.",
    extraFields: locationFields,
    extraColumns: locationFields.map((f): ExtraColumn =>
      f.type === "ref" ? refColumn(f.name, f.label, f.ref!) : column(f.name, f.label)),
  },
};

export const masterKeys = Object.keys(masterRegistry) as MasterKey[];
export const isMasterKey = (value: string): value is MasterKey => value in masterRegistry;
export const masterPath = (key: MasterKey) => `masters/${key}`;
