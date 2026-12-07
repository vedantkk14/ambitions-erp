import type { CatalogItem, Currency, Customer } from "../types/quotation";
import { masterSeedId, uomIdFromLegacy } from "../masters/adapters";

// Shared mock master data for CRM & Sales (customers, items, rates, terms).
// Replace with /api/customers/, /api/items/ … when Django is connected.

export const exchangeRates: Record<Currency, number> = { AED: 1, SAR: 0.979333, OMR: 9.551463, USD: 3.6725, INR: 0.039423, NGN: 0.002693, GHS: 0.308442 };

export const customers: Customer[] = [
  { id: "c-naboodah", name: "Al Naboodah Group Enterprises", country: "UAE", city: "Dubai", trn: "100234567800003", paymentTerms: "30 days from invoice", status: "active",
    contacts: [{ id: "p1", name: "Rashid Al Mansoori", email: "rashid@example.ae", phone: "+971 50 123 4567" }, { id: "p2", name: "Priya Nair", email: "priya@example.ae", phone: "+971 55 765 4321" }] },
  { id: "c-asgc", name: "ASGC Construction", country: "UAE", city: "Dubai", trn: "100345678900003", paymentTerms: "50% advance, balance before delivery", status: "active",
    contacts: [{ id: "p3", name: "Imran Siddiqui", email: "imran@example.ae", phone: "+971 52 222 3344" }] },
  { id: "c-dm", name: "Dubai Municipality – Projects Department", country: "UAE", city: "Dubai", trn: "100456789000003", paymentTerms: "60 days from invoice", status: "active",
    contacts: [{ id: "p4", name: "Eng. Mariam Al Falasi", email: "mariam@example.ae", phone: "+971 4 221 5555" }] },
  { id: "c-khansaheb", name: "Khansaheb Civil Engineering", country: "UAE", city: "Dubai", trn: "100567890100003", paymentTerms: "30 days from invoice", status: "active",
    contacts: [{ id: "p5", name: "George Mathew", email: "george@example.ae", phone: "+971 50 909 1122" }] },
  { id: "c-alec", name: "ALEC Engineering & Contracting", country: "UAE", city: "Dubai", trn: "100678901200003", paymentTerms: "45 days from invoice", status: "active",
    contacts: [{ id: "p6", name: "Sophie Turner", email: "sophie@example.ae", phone: "+971 56 300 4500" }] },
  { id: "c-ghantoot", name: "Ghantoot Gulf Contracting", country: "UAE", city: "Abu Dhabi", trn: "100789012300003", paymentTerms: "30 days from invoice", status: "active",
    contacts: [{ id: "p7", name: "Khalid Al Hammadi", email: "khalid@example.ae", phone: "+971 2 555 7788" }] },
  { id: "c-nesma", name: "Nesma & Partners Contracting", country: "KSA", city: "Riyadh", trn: "300123456700003", paymentTerms: "Letter of credit at sight", status: "active",
    contacts: [{ id: "p8", name: "Abdullah Al Qahtani", email: "abdullah@example.sa", phone: "+966 11 456 7890" }] },
  { id: "c-desertline", name: "Desert Line Projects", country: "KSA", city: "Jeddah", trn: "300234567800003", paymentTerms: "30 days from invoice", status: "on_hold",
    contacts: [{ id: "p9", name: "Faris Al Harbi", email: "faris@example.sa", phone: "+966 12 345 6789" }] },
  { id: "c-bawani", name: "Al Bawani Contracting", country: "KSA", city: "Tabuk", trn: null, paymentTerms: "50% advance, 50% on delivery", status: "active",
    contacts: [{ id: "p10", name: "Yousef Al Shehri", email: "yousef@example.sa", phone: "+966 14 222 1100" }] },
  { id: "c-galfar", name: "Galfar Engineering & Contracting", country: "Oman", city: "Muscat", trn: "OM1100012345", paymentTerms: "60 days from invoice", status: "active",
    contacts: [{ id: "p11", name: "Salim Al Busaidi", email: "salim@example.om", phone: "+968 24 123 456" }] },
  { id: "c-muscatfencing", name: "Muscat Fencing Trading LLC", country: "Oman", city: "Muscat", trn: "OM1100067890", paymentTerms: "Cash in advance", status: "blocked",
    contacts: [{ id: "p12", name: "Hamed Al Rawahi", email: "hamed@example.om", phone: "+968 24 654 321" }] },
  { id: "c-gulfperimeter", name: "Gulf Perimeter Solutions LLC", country: "UAE", city: "Sharjah", trn: null, paymentTerms: "30 days from invoice", status: "active",
    contacts: [{ id: "p13", name: "Anil Kumar", email: "anil@example.ae", phone: "+971 6 555 0101" }] },
];

const baseItems: CatalogItem[] = [
  { id: "i-clf24", code: "CLF-24", name: "Chain link fence 2.4 m", specification: "PVC-coated green, 50×50 mm mesh, 4 mm wire, line posts every 3 m", uom: "m", unitPrice: 42, unitCost: 31 },
  { id: "i-clf30", code: "CLF-30", name: "Chain link fence 3.0 m", specification: "Hot-dip galvanized, 50×50 mm mesh, 4 mm wire, 3 strands barbed wire", uom: "m", unitPrice: 55, unitCost: 40 },
  { id: "i-wmp20", code: "WMP-20", name: "Welded mesh panel 2.0 × 2.5 m", specification: "Galvanized, 75×12.5 mm aperture, 4 mm wire, V-folds", uom: "pcs", unitPrice: 185, unitCost: 128 },
  { id: "i-wmp358", code: "WMP-358", name: "358 security mesh panel 2.4 m", specification: "76.2×12.7 mm aperture, 4 mm wire, polyester powder coated RAL 6005", uom: "pcs", unitPrice: 340, unitCost: 238 },
  { id: "i-pal24", code: "PAL-24", name: "Palisade fence 2.4 m W-section", specification: "Triple-pointed pales, hot-dip galvanized, 2.75 m bays", uom: "m", unitPrice: 165, unitCost: 118 },
  { id: "i-gab211", code: "GAB-211", name: "Gabion basket 2 × 1 × 1 m", specification: "Hexagonal 80×100 mesh, 2.7 mm Zn-Al wire, PVC coated", uom: "pcs", unitPrice: 95, unitCost: 64 },
  { id: "i-gabm", code: "GAB-M", name: "Gabion mattress 3 × 2 × 0.3 m", specification: "Hexagonal 60×80 mesh, 2.2 mm Zn-Al wire", uom: "pcs", unitPrice: 140, unitCost: 98 },
  { id: "i-gte-sld8", code: "GTE-SLD8", name: "Cantilever sliding gate 8 m", specification: "Galvanized + powder coated, motor-ready, with guide posts", uom: "set", unitPrice: 18500, unitCost: 12900 },
  { id: "i-gte-sw4", code: "GTE-SW4", name: "Double swing gate 4 m", specification: "Welded mesh infill, 2.4 m high, lockable drop bolt", uom: "set", unitPrice: 6200, unitCost: 4300 },
  { id: "i-gtx200", code: "GTX-200", name: "Non-woven geotextile 200 gsm", specification: "Polypropylene, needle-punched, 4 m roll width", uom: "m²", unitPrice: 4.8, unitCost: 3.1 },
  { id: "i-ggd40", code: "GGD-40", name: "HDPE biaxial geogrid 40 kN", specification: "40/40 kN/m, 4 m roll width", uom: "m²", unitPrice: 11.5, unitCost: 7.9 },
  { id: "i-ins-clf", code: "INS-CLF", name: "Installation – chain link fence", specification: "Post setting, mesh tensioning and line wires", uom: "m", unitPrice: 14, unitCost: 9 },
  { id: "i-ins-gte", code: "INS-GTE", name: "Installation – gate", specification: "Setting out, foundations and commissioning", uom: "set", unitPrice: 2400, unitCost: 1500 },
  { id: "i-ftg", code: "CIV-FTG", name: "Concrete footing for posts", specification: "C25 concrete, 400×400×600 mm", uom: "nos", unitPrice: 65, unitCost: 44 },
];

/** [item type code, material type code | null, storage condition code | null] per item code. */
const itemMasters: Record<string, [string, string | null, string | null]> = {
  "CLF-24": ["FINISHED_GOOD", "PVC_STEEL", "OUTDOOR_YARD"], "CLF-30": ["FINISHED_GOOD", "GI", "OUTDOOR_YARD"],
  "WMP-20": ["FINISHED_GOOD", "GI", "STACK_LIMIT"], "WMP-358": ["FINISHED_GOOD", "MS", "STACK_LIMIT"],
  "PAL-24": ["FINISHED_GOOD", "GI", "OUTDOOR_YARD"], "GAB-211": ["FINISHED_GOOD", "GI", "OUTDOOR_YARD"],
  "GAB-M": ["FINISHED_GOOD", "GI", "OUTDOOR_YARD"], "GTE-SLD8": ["FINISHED_GOOD", "GI", "INDOOR"],
  "GTE-SW4": ["FINISHED_GOOD", "GI", "INDOOR"], "GTX-200": ["FINISHED_GOOD", "PP", "NO_SUN"],
  "GGD-40": ["FINISHED_GOOD", "HDPE", "NO_SUN"], "INS-CLF": ["SERVICE", null, null],
  "INS-GTE": ["SERVICE", null, null], "CIV-FTG": ["FINISHED_GOOD", "CONCRETE", "OUTDOOR_YARD"],
};
// Legacy names ("m", "pcs", …) are mapped to UOM master ids in one place: masters/adapters.ts.
export const items: CatalogItem[] = baseItems.map((item) => {
  const [type, material, storage] = itemMasters[item.code] ?? ["FINISHED_GOOD", null, null];
  const uomId = uomIdFromLegacy(item.uom);
  return {
    ...item,
    itemTypeId: masterSeedId("item-types", type),
    materialTypeId: material ? masterSeedId("material-types", material) : null,
    storageConditionId: storage ? masterSeedId("storage-conditions", storage) : null,
    baseUomId: uomId,
    salesUomId: uomId,
  };
});

export const termsTemplates = [
  { id: "standard", name: "Standard supply",
    body: "1. Prices are valid until the date shown on this quotation.\n2. Prices exclude VAT unless shown separately.\n3. The delivery period starts on receipt of the signed order and any advance payment.\n4. Goods remain the property of Ambitions Metal Products LLC until paid in full.\n5. Quantity changes are charged at the quoted unit rates." },
  { id: "install", name: "Supply & install",
    body: "1. Prices are valid until the date shown on this quotation.\n2. Site access, clear working area, water and power are provided by the client.\n3. Civil works, excavation in rock and removal of existing fencing are excluded unless listed.\n4. Measurement for payment is based on the installed length on site.\n5. Defects liability period: 12 months from handover." },
  { id: "export", name: "GCC export",
    body: "1. Prices are Ex-works Dubai Investment Park unless stated otherwise.\n2. Customs clearance, duties and taxes at destination are paid by the buyer.\n3. Payment by irrevocable letter of credit or advance bank transfer.\n4. Delivery period is subject to confirmation at the time of order." },
];


export interface CustomerAccount {
  /** Government customers must supply an LPO before an order is confirmed. */
  type: "government" | "private";
  /** AED, minor units. */
  creditLimit: number;
  outstanding: number;
  overdue: number;
  siteAddresses: string[];
}
const aed = (value: number) => Math.round(value * 100);
export const customerAccounts: Record<string, CustomerAccount> = {
  "c-naboodah": { type: "private", creditLimit: aed(1_500_000), outstanding: aed(420_000), overdue: 0, siteAddresses: ["Plot 597-1234, Dubai Investment Park 2, Dubai", "JAFZA South, Gate 4, Jebel Ali, Dubai", "Business Bay, Bay Avenue site office, Dubai"] },
  "c-asgc": { type: "private", creditLimit: aed(800_000), outstanding: aed(760_000), overdue: 0, siteAddresses: ["Al Quoz Industrial 4, Street 18, Dubai", "Dubai Hills Estate, Parkway Vistas, Dubai", "Damac Lagoons, Malta cluster, Dubai"] },
  "c-dm": { type: "government", creditLimit: aed(5_000_000), outstanding: aed(1_200_000), overdue: 0, siteAddresses: ["Hatta Dam road, Hatta, Dubai", "Mushrif Park, Al Khawaneej Road, Dubai", "Al Qudra Lakes, Saih Al Salam, Dubai"] },
  "c-khansaheb": { type: "private", creditLimit: aed(1_200_000), outstanding: aed(310_000), overdue: aed(46_500), siteAddresses: ["Dubai World Central, Aviation District, Dubai", "Al Barsha South 2, Dubai", "Expo City Dubai, Gate 3"] },
  "c-alec": { type: "private", creditLimit: aed(2_000_000), outstanding: aed(240_000), overdue: 0, siteAddresses: ["Dubai South, Logistics District, Dubai", "Meydan District One, Dubai"] },
  "c-ghantoot": { type: "private", creditLimit: aed(1_000_000), outstanding: aed(150_000), overdue: 0, siteAddresses: ["Al Dhafra solar park, Abu Dhabi", "Mussafah M-40, Abu Dhabi"] },
  "c-nesma": { type: "private", creditLimit: aed(3_000_000), outstanding: aed(900_000), overdue: 0, siteAddresses: ["King Salman Park, Riyadh, KSA", "Riyadh Metro Depot 4, Riyadh, KSA"] },
  "c-desertline": { type: "private", creditLimit: aed(400_000), outstanding: aed(395_000), overdue: aed(120_000), siteAddresses: ["Jeddah Industrial City, Phase 5, KSA"] },
  "c-bawani": { type: "private", creditLimit: aed(600_000), outstanding: aed(80_000), overdue: 0, siteAddresses: ["Labour camp site, Tabuk, KSA"] },
  "c-galfar": { type: "private", creditLimit: aed(1_800_000), outstanding: aed(520_000), overdue: 0, siteAddresses: ["Sohar Port, logistics yard B, Oman", "Duqm refinery, temporary works area, Oman"] },
  "c-muscatfencing": { type: "private", creditLimit: aed(100_000), outstanding: aed(98_000), overdue: aed(98_000), siteAddresses: ["Muscat International Airport cargo village, Oman"] },
  "c-gulfperimeter": { type: "private", creditLimit: aed(300_000), outstanding: aed(60_000), overdue: 0, siteAddresses: ["Al Rahmaniya 3, Sharjah", "Ajman Marina, Ajman"] },
};
