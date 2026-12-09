import type { MasterKey } from "./registry";

/** Mirrors backend `seed_masters`. Codes must stay identical so mock and API data are interchangeable. */
type Row = { code: string; name: string; default?: boolean; system?: boolean } & Record<string, unknown>;
const r = (code: string, name: string, extra: Record<string, unknown> = {}): Row => ({ code, name, ...extra });
const names = (rows: [string, string][]) => rows.map(([c, n]) => r(c, n));

const aed = (code: string, name: string, symbol: string, rate: string, extra = {}) =>
  r(code, name, { symbol, rate_to_aed: rate, ...extra });
const country = (code: string, name: string, capital: string, dial_code: string, internet_code: string, currency: number, extra = {}) =>
  r(code, name, { capital, dial_code, internet_code, currency, ...extra });
// Mock ids are the row position, so `country`/`currency` refer to positions below.
const states = (code: string, id: number, list: string[]) =>
  list.map((name) => r(`${code}-${name.replaceAll(" ", "-")}`, name, { country: id, default: name === "DUBAI" }));

export const masterSeed: Record<MasterKey, Row[]> = {
  "enquiry-sources": [
    r("WEBSITE", "Website", { default: true }), r("REFERRAL", "Referral"), r("INSTAGRAM", "Instagram"), r("FACEBOOK", "Facebook"),
    r("GOOGLE_ADS", "Google Ads"), r("WALK_IN", "Walk-in"), r("COLD_CALL", "Cold call"), r("EVENT", "Event"), r("OTHER", "Other"),
  ],
  currencies: [
    aed("AED", "UNITED ARAB EMIRATES DIRHAM", "د.إ", "1.000000", { default: true, system: true }),
    aed("SAR", "SAUDI RIYAL", "﷼", "0.979333"), aed("NGN", "NIGERIAN NAIRA", "₦", "0.002693"),
    aed("GHS", "GHANAIAN CEDI", "GH₵", "0.308442"), aed("INR", "INDIAN RUPEE", "₹", "0.039423"),
    aed("USD", "US DOLLAR", "$", "3.672500"), aed("OMR", "OMANI RIAL", "ر.ع.", "9.551463"),
  ],
  countries: [
    country("SA", "SAUDI ARABIA", "RIYADH", "+966", ".sa", 2), country("AE", "UAE", "Dubai", "+971", ".ae", 1, { default: true }),
    country("GH", "GHANA", "Accra", "+233", ".GN", 4), country("NG", "NIGERIA", "Lagos", "+234", ".NG", 3),
  ],
  states: [
    ...states("SA", 1, ["AL-JOUF", "AL-BAHA", "NAJRAN", "JAZAN", "NORTHERN BORDER", "HAYEL", "TABOUK", "ASEER", "EASTERN REGION", "AL-QASEEM", "AL-MADINAH", "MAKKAH", "AL-RIYADH"]),
    ...states("AE", 2, ["DUBAI"]),
    ...states("NG", 4, ["ZAMFARA", "YOBE", "TARABA", "SOKOTO", "RIVERS", "PLATEAU", "OSUN", "ONDO"]),
  ],
  locations: [
    r("DXB-ORG", "Dubai", { location_type: "ORGANISATION", location_number: 1, default: true }),
    r("DXB-STORE", "Dubai", { location_type: "STORE", location_number: 0, company_name: "AMBITIONS METAL PRODUCTS LLC", is_active: false }),
    r("PNQ-ORG", "Pune", { location_type: "ORGANISATION", location_number: 1 }),
  ],
  "item-types": [
    r("RAW_MATERIAL", "Raw Material", { is_stocked: true, can_purchase: true, can_sell: false, can_produce: false }),
    r("SEMI_FINISHED", "Semi-finished", { is_stocked: true, can_purchase: false, can_sell: false, can_produce: true }),
    r("FINISHED_GOOD", "Finished Good", { is_stocked: true, can_purchase: false, can_sell: true, can_produce: true, default: true }),
    r("CONSUMABLE", "Consumable", { is_stocked: true, can_purchase: true, can_sell: false, can_produce: false }),
    r("SPARE_PART", "Spare Part", { is_stocked: true, can_purchase: true, can_sell: true, can_produce: false }),
    r("PACKAGING", "Packaging", { is_stocked: true, can_purchase: true, can_sell: false, can_produce: false }),
    r("SERVICE", "Service", { is_stocked: false, can_purchase: true, can_sell: true, can_produce: false }),
  ],
  "material-types": [
    r("GI", "Galvanized Steel (GI)", { default: true }), r("PVC_STEEL", "PVC-coated Steel"), r("MS", "Mild Steel"),
    r("SS", "Stainless Steel"), r("ALU", "Aluminium"), r("HDPE", "HDPE"), r("PP", "Polypropylene"), r("CONCRETE", "Concrete"),
  ],
  "storage-conditions": [
    r("INDOOR", "Indoor/Covered", { default: true, handling_notes: "Keep under cover and off the floor." }),
    r("OUTDOOR_YARD", "Outdoor Yard", { handling_notes: "Store on pallets or timber bearers." }),
    r("DRY", "Dry Area", { handling_notes: "Keep dry; avoid contact with water and condensation." }),
    r("NO_SUN", "Away from Sunlight", { handling_notes: "Protect from direct sunlight and heat (UV-sensitive material)." }),
    r("HAZARDOUS", "Hazardous", { handling_notes: "Segregate; follow the safety data sheet; restricted access." }),
    r("STACK_LIMIT", "Stack Limit", { handling_notes: "Do not stack above the marked limit." }),
  ],
  uoms: [
    r("KG", "Kilogram", { symbol: "kg", category: "weight", decimals: 2, system: true }),
    r("TON", "Metric Ton", { symbol: "t", category: "weight", decimals: 3, system: true }),
    r("M", "Metre", { symbol: "m", category: "length", decimals: 2, system: true }),
    r("SQM", "Square Metre", { symbol: "m²", category: "area", decimals: 2, system: true }),
    r("ROLL", "Roll", { symbol: "roll", category: "count", decimals: 0, system: true }),
    r("COIL", "Coil", { symbol: "coil", category: "count", decimals: 0, system: true }),
    r("NOS", "Numbers", { symbol: "nos", category: "count", decimals: 0, system: true, default: true }),
    r("SET", "Set", { symbol: "set", category: "count", decimals: 0, system: true }),
    r("BUNDLE", "Bundle", { symbol: "bdl", category: "count", decimals: 0, system: true }),
    r("PALLET", "Pallet", { symbol: "plt", category: "count", decimals: 0, system: true }),
    r("LTR", "Litre", { symbol: "L", category: "volume", decimals: 2, system: true }),
  ],
  "enquiry-statuses": [
    r("NEW", "New", { color: "#3B82F6", stage: "open", default: true }),
    r("CONTACTED", "Contacted", { color: "#06B6D4", stage: "open" }),
    r("SITE_VISIT", "Site Visit", { color: "#8B5CF6", stage: "open" }),
    r("ESTIMATION", "Under Estimation", { color: "#F59E0B", stage: "open" }),
    r("QUOTE_SENT", "Quotation Sent", { color: "#6366F1", stage: "open" }),
    r("NEGOTIATION", "Negotiation", { color: "#EC4899", stage: "open" }),
    r("ON_HOLD", "On Hold", { color: "#6B7280", stage: "on_hold" }),
    r("WON", "Won", { color: "#16A34A", stage: "won", system: true }),
    r("LOST", "Lost", { color: "#DC2626", stage: "lost", system: true }),
  ],
  "enquiry-sectors": names([
    ["GOVERNMENT", "Government"], ["UTILITIES", "Utilities"], ["OIL_GAS", "Oil & Gas"], ["INFRASTRUCTURE", "Infrastructure"],
    ["RAILWAYS", "Railways"], ["REAL_ESTATE", "Real Estate"], ["INDUSTRIAL", "Industrial"], ["RESIDENTIAL", "Residential"],
    ["AGRICULTURE", "Agriculture"],
  ]).map((row, i) => (i === 0 ? { ...row, default: true } : row)),
  "scopes-of-work": [
    r("SUPPLY", "Supply Only", { includes_supply: true, includes_delivery: false, includes_installation: false }),
    r("SUPPLY_DELIVERY", "Supply & Delivery", { includes_supply: true, includes_delivery: true, includes_installation: false }),
    r("SUPPLY_INSTALL", "Supply & Installation", { includes_supply: true, includes_delivery: true, includes_installation: true, default: true }),
    r("INSTALL_ONLY", "Installation Only", { includes_supply: false, includes_delivery: false, includes_installation: true }),
    r("MAINTENANCE", "Repair / Maintenance", { includes_supply: false, includes_delivery: false, includes_installation: true }),
  ],
  "job-types": names([
    ["CHAIN_LINK", "Chain Link"], ["WELDED_MESH", "Welded Mesh"], ["PALISADE", "Palisade"], ["HIGH_SECURITY", "High-Security"],
    ["TEMPORARY", "Temporary Fencing"], ["GATES", "Gates"], ["GABIONS", "Gabions"], ["GUARD_RAILS", "Guard Rails"],
    ["GEOSYNTHETICS", "Geosynthetics"],
  ]).map((row, i) => (i === 0 ? { ...row, default: true } : row)),
};
