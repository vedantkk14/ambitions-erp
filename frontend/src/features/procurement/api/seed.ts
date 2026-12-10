/** Seeded demo data. Only `api/index.ts` may import this file. */
import { addDays, todayDubai } from "../lib/format";
import type { Item, Me, Permission, Role, Supplier, SupplierDoc, Mapping, Uom } from "../types";

const today = todayDubai();
const d = (days: number) => addDays(today, days);

/* ---------- Users / roles ---------- */
const ALL: Permission[] = ["supplier.edit", "supplier.status", "supplier.bank", "price.view", "mapping.edit", "inventory.value", "inventory.import", "inventory.lock", "production.machines", "production.cost"];
export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  admin: ALL,
  proc_manager: ALL,
  buyer: ["supplier.edit", "price.view", "mapping.edit", "inventory.value"],
  viewer: [],
  director: ["inventory.value", "production.cost"],
  prod_manager: ["inventory.value", "production.machines", "production.cost"],
  supervisor: ["production.machines"],
};
export const USERS: Record<Role, Omit<Me, "permissions">> = {
  admin: { id: "u_faisal", name: "Faisal Ahmed", role: "admin" },
  proc_manager: { id: "u_priya", name: "Priya Nair", role: "proc_manager" },
  buyer: { id: "u_omar", name: "Omar Haddad", role: "buyer" },
  viewer: { id: "u_sara", name: "Sara Al Mansoori", role: "viewer" },
  director: { id: "u_khalid", name: "Khalid Al Suwaidi", role: "director" },
  prod_manager: { id: "u_arun", name: "Arun Menon", role: "prod_manager" },
  supervisor: { id: "u_rashid", name: "Rashid Khan", role: "supervisor", lineId: "CL-1", shift: "day" },
};

/** Mock FX: 1 unit = rate AED. */
export const FX_RATES = { AED: 1, USD: 3.6725, EUR: 4.0215 } as const;

/* ---------- Items ---------- */
const item = (id: string, code: string, name: string, spec: string, category: Item["category"], baseUom: Uom, onHand: number, reserved: number, onOrder: number, minStock: number): Item =>
  ({ id, code, name, spec, category, baseUom, onHand, available: onHand - reserved, onOrder, minStock });

export const items: Item[] = [
  item("it_01", "GI-WR-250", "GI wire 2.50 mm", "Low carbon, Zn 60 g/m², 500 kg coil", "GI wire", "kg", 18_450, 6_200, 20_000, 15_000),
  item("it_02", "GI-WR-400", "GI wire 4.00 mm heavy coat", "Zn 240 g/m², tensile 400–550 N/mm²", "GI wire", "kg", 7_820, 7_500, 0, 10_000),
  item("it_03", "GI-WR-200B", "GI binding wire 2.00 mm", "Soft annealed, Zn 40 g/m², 25 kg coil", "GI wire", "kg", 3_125.5, 400, 5_000, 2_500),
  item("it_04", "PVC-WR-30G", "PVC coated wire 3.0/2.2 mm green", "RAL 6005, core Zn 60 g/m²", "PVC wire", "kg", 9_040, 2_150, 12_000, 8_000),
  item("it_05", "PVC-WR-25B", "PVC coated wire 2.5/1.8 mm black", "RAL 9005, UV stabilised", "PVC wire", "kg", 1_210, 1_050, 0, 4_000),
  item("it_06", "MS-PST-6060", "MS square post 60×60×2.0 mm", "S235JR, 2.4 m, pre-galvanised", "MS posts", "pcs", 2_480, 600, 1_500, 1_000),
  item("it_07", "MS-PST-483", "MS round post 48.3×2.5 mm", "S275, 3.0 m, HDG after fabrication", "MS posts", "pcs", 640, 640, 0, 800),
  item("it_08", "MS-ANG-4040", "MS angle 40×40×4 mm", "S235JR, 6 m bar", "MS posts", "pcs", 315, 120, 400, 200),
  item("it_09", "ZN-SHG-995", "Zinc ingot SHG 99.995%", "ASTM B6, 25 kg ingots", "Zinc", "kg", 42_300, 8_000, 50_000, 30_000),
  item("it_10", "ZN-AL5", "Zinc-aluminium alloy Zn-5%Al", "Galfan grade, 1 t jumbo", "Zinc", "kg", 5_600, 1_000, 0, 6_000),
  item("it_11", "FST-BLT-M10", "Hex bolt M10×30 HDG", "Grade 8.8, with nut & washer", "Fasteners", "pcs", 12_400, 3_000, 0, 5_000),
  item("it_12", "CNS-FLX-ZAC", "Flux zinc ammonium chloride", "Double salt, 50 kg bag", "Consumables", "kg", 950, 100, 0, 500),
  item("it_13", "CNS-HCL-33", "Hydrochloric acid 33%", "Technical grade, IBC 1,000 L", "Consumables", "kg", 3_800, 0, 4_000, 2_000),
  item("it_14", "PVC-CMP-G", "PVC compound granules green", "Shore A 90, RAL 6005", "PVC wire", "kg", 0, 0, 0, 1_000),
];

/* ---------- Suppliers ---------- */
let docSeq = 0;
const doc = (type: SupplierDoc["type"], number: string, days: number): SupplierDoc => ({ id: `sd_${++docSeq}`, type, number, expiry: d(days), fileName: `${type.replace(/\s/g, "-").toLowerCase()}-${number}.pdf` });

type SupplierSeed = Pick<Supplier, "name" | "type" | "categories" | "country" | "city" | "trn" | "currency" | "paymentTerms" | "leadTimeDays" | "status"> &
  Partial<Pick<Supplier, "statusReason" | "tradeLicenceNo" | "tradeLicenceExpiry" | "documents" | "bank" | "contacts">> & { perf: [number, number, number] };

const seeds: SupplierSeed[] = [
  { name: "Al Noor Wire Industries LLC", type: "Manufacturer", categories: ["GI wire", "PVC wire"], country: "United Arab Emirates", city: "Sharjah", trn: "100234567800003", currency: "AED", paymentTerms: "Net 60", leadTimeDays: 7, status: "Active", tradeLicenceNo: "SHJ-614203", tradeLicenceExpiry: d(210), documents: [doc("ISO 9001", "QMS-44102", 180), doc("Trade licence", "SHJ-614203", 210)], bank: { bankName: "Emirates Islamic", accountName: "Al Noor Wire Industries LLC", iban: "AE070331234567890123456", swift: "MEBLAEAD" }, perf: [94, 1.2, 6] },
  { name: "Gulf Galvanizing Supplies FZE", type: "Distributor", categories: ["Zinc", "Consumables"], country: "United Arab Emirates", city: "Jebel Ali", trn: "100398765400003", currency: "AED", paymentTerms: "Net 30", leadTimeDays: 5, status: "Active", tradeLicenceNo: "JAFZA-20931", tradeLicenceExpiry: d(19), documents: [doc("ISO 9001", "GG-9001-17", 22), doc("Trade licence", "JAFZA-20931", 19)], perf: [88, 0.4, 5] },
  { name: "Desert Line Metals Trading LLC", type: "Trader", categories: ["MS posts"], country: "United Arab Emirates", city: "Dubai", trn: "100512340900003", currency: "AED", paymentTerms: "Net 45", leadTimeDays: 10, status: "Active", tradeLicenceNo: "DED-881245", tradeLicenceExpiry: d(320), documents: [doc("ISO 9001", "DLM-QA-2210", -12)], perf: [81, 3.1, 12] },
  { name: "Falcon Fasteners LLC", type: "Distributor", categories: ["Fasteners"], country: "United Arab Emirates", city: "Ajman", trn: "100777120300003", currency: "AED", paymentTerms: "Net 30", leadTimeDays: 3, status: "On hold", statusReason: "Two consecutive late deliveries; under performance review.", tradeLicenceNo: "AJM-33019", tradeLicenceExpiry: d(95), documents: [], perf: [62, 2.2, 6] },
  { name: "Khaleej Process Chemicals FZCO", type: "Distributor", categories: ["Consumables"], country: "United Arab Emirates", city: "Dubai Silicon Oasis", trn: "100654321900003", currency: "AED", paymentTerms: "Advance", leadTimeDays: 4, status: "Active", documents: [doc("ISO 14001", "KPC-EMS-77", 8), doc("ISO 45001", "KPC-OHS-12", 300)], perf: [97, 0, 4] },
  { name: "Tianjin Ruifeng Steel Wire Co., Ltd.", type: "Manufacturer", categories: ["GI wire"], country: "China", city: "Tianjin", trn: "", currency: "USD", paymentTerms: "LC at sight", leadTimeDays: 45, status: "Active", documents: [doc("ISO 9001", "CN-RF-0091", 400), doc("Mill certificate", "RF-MTC-2026", 150)], bank: { bankName: "Bank of China Tianjin Branch", accountName: "Tianjin Ruifeng Steel Wire Co Ltd", iban: "", swift: "BKCHCNBJ200" }, perf: [86, 1.8, 49] },
  { name: "Anping Huaxin Mesh & Wire Co.", type: "Manufacturer", categories: ["GI wire", "PVC wire"], country: "China", city: "Hengshui", trn: "", currency: "USD", paymentTerms: "LC 90 days", leadTimeDays: 50, status: "Active", documents: [doc("ISO 9001", "AH-QMS-5512", 27)], perf: [79, 2.6, 56] },
  { name: "Ningbo Zhenhai Polymer Compounds", type: "Manufacturer", categories: ["PVC wire"], country: "China", city: "Ningbo", trn: "", currency: "USD", paymentTerms: "Advance", leadTimeDays: 35, status: "Active", documents: [], perf: [91, 0.9, 33] },
  { name: "Shree Ganesh Wire Products Pvt Ltd", type: "Manufacturer", categories: ["GI wire"], country: "India", city: "Jamshedpur", trn: "", currency: "USD", paymentTerms: "LC at sight", leadTimeDays: 30, status: "Active", documents: [doc("ISO 9001", "SG-IN-3301", 60)], perf: [90, 1.1, 28] },
  { name: "Rajkot Steel Tubes Pvt Ltd", type: "Manufacturer", categories: ["MS posts"], country: "India", city: "Rajkot", trn: "", currency: "USD", paymentTerms: "Net 60", leadTimeDays: 28, status: "Active", documents: [doc("ISO 9001", "RST-Q-118", 5)], perf: [84, 2.0, 31] },
  { name: "Malabar Zinc & Alloys Pvt Ltd", type: "Manufacturer", categories: ["Zinc"], country: "India", city: "Kochi", trn: "", currency: "USD", paymentTerms: "Advance", leadTimeDays: 21, status: "Active", documents: [doc("ISO 9001", "MZA-9001-04", 240)], perf: [95, 0.2, 20] },
  { name: "Rhein Draht GmbH", type: "Manufacturer", categories: ["GI wire"], country: "Germany", city: "Duisburg", trn: "", currency: "EUR", paymentTerms: "Net 30", leadTimeDays: 40, status: "Active", documents: [doc("ISO 9001", "DE-RD-7781", 500), doc("ISO 14001", "DE-RD-1401", 500)], perf: [98, 0.1, 38] },
  { name: "Sahara Scrap & Metals LLC", type: "Trader", categories: ["MS posts", "Zinc"], country: "United Arab Emirates", city: "Sharjah", trn: "100888999000003", currency: "AED", paymentTerms: "Advance", leadTimeDays: 2, status: "Blacklisted", statusReason: "Supplied mislabelled zinc ingots (purity < 99.5%) on PO-0018.", documents: [], perf: [55, 18.5, 4] },
];

const createdAt = `${d(-240)}T08:00:00+04:00`;
export const suppliers: Supplier[] = seeds.map((s, i) => {
  const [onTimePct, rejectionPct, avgLeadDays] = s.perf;
  const n = i + 1;
  return {
    id: `sup_${n.toString().padStart(2, "0")}`,
    code: `SUP-${n.toString().padStart(4, "0")}`,
    name: s.name, type: s.type, categories: s.categories, country: s.country, city: s.city, address: s.city ? `${s.city}, ${s.country}` : "",
    trn: s.trn, tradeLicenceNo: s.tradeLicenceNo ?? "", tradeLicenceExpiry: s.tradeLicenceExpiry ?? "",
    currency: s.currency, paymentTerms: s.paymentTerms, leadTimeDays: s.leadTimeDays,
    status: s.status, statusReason: s.statusReason ?? "",
    contacts: s.contacts ?? [
      { id: `c_${n}_1`, name: ["Ahmed Saleh", "Wang Lei", "Vikram Shah", "Maria Klein", "Hassan Karim"][i % 5], role: "Sales manager", email: `sales${n}@supplier${n}.example`, phone: `+971 4 ${(3300000 + n * 1371).toString().slice(0, 3)} ${(1000 + n * 37).toString()}`, primary: true },
      { id: `c_${n}_2`, name: ["Nadia Farouk", "Zhang Min", "Anita Rao", "Jonas Weber", "Rami Aziz"][i % 5], role: "Accounts", email: `accounts${n}@supplier${n}.example`, phone: "", primary: false },
    ],
    documents: s.documents ?? [],
    bank: s.bank ?? { bankName: "", accountName: "", iban: "", swift: "" },
    version: 1,
    createdAt, createdBy: n % 2 ? USERS.buyer.id : USERS.proc_manager.id, updatedAt: createdAt,
    performance: {
      onTimePct, rejectionPct, avgLeadDays,
      poHistory: Array.from({ length: 4 }, (_, k) => ({
        code: `PO-${(30 - k * 4 - (n % 4)).toString().padStart(4, "0")}`,
        date: d(-20 - k * 37 - n),
        valueMinor: (12_000 + ((n * 7919 + k * 3571) % 90_000)) * 100,
        currency: s.currency,
        status: k === 0 ? "Partially received" : "Closed",
      })),
    },
    activity: [{ id: `a_${n}`, at: createdAt, by: n % 2 ? USERS.buyer.name : USERS.proc_manager.name, action: "Created" }],
    attachments: [],
    docAlert: null,
  };
});

/* ---------- Item–supplier mappings ---------- */
type MapSeed = [itemId: string, supplierIdx: number, code: string, uom: Uom, conv: number, priceMajor: number, moq: number, lead: number, validDays: number, preferred: boolean];
const mapSeeds: MapSeed[] = [
  ["it_01", 1, "ANW-GI250", "kg", 1, 3.42, 2000, 7, 60, true],
  ["it_01", 6, "RF-2.5-Z60", "MT", 1000, 820, 20, 45, 25, false],
  ["it_01", 9, "SGW/GI/2.5", "MT", 1000, 805, 25, 30, -10, false],
  ["it_02", 1, "ANW-GI400HC", "kg", 1, 3.95, 2000, 7, 45, true],
  ["it_02", 12, "RD-4.0-240", "MT", 1000, 1015, 10, 40, 120, false],
  ["it_03", 1, "ANW-BW200", "coil", 25, 92, 40, 5, 30, true],
  ["it_03", 7, "AH-BW2.0", "MT", 1000, 860, 10, 50, 90, false],
  ["it_04", 7, "AH-PVC30G", "MT", 1000, 1120, 10, 50, 40, true],
  ["it_04", 1, "ANW-PVC3022G", "kg", 1, 4.65, 1000, 7, 15, false],
  ["it_05", 1, "ANW-PVC2518B", "kg", 1, 4.8, 1000, 7, -5, true],
  ["it_06", 3, "DLM-SQ60-2.4", "pcs", 1, 46.5, 200, 10, 30, true],
  ["it_06", 10, "RST-6060-24", "bundle", 50, 590, 20, 28, 75, false],
  ["it_07", 10, "RST-R483-3", "bundle", 37, 610, 10, 28, 75, true],
  ["it_08", 3, "DLM-ANG40", "pcs", 1, 52, 100, 10, -30, true],
  ["it_09", 11, "MZA-SHG", "MT", 1000, 3150, 25, 21, 20, true],
  ["it_09", 2, "GGS-ZN-SHG", "kg", 1, 12.1, 1000, 5, 10, false],
  ["it_10", 2, "GGS-ZNAL5", "kg", 1, 12.9, 1000, 5, 50, true],
  ["it_10", 11, "MZA-ZA5", "MT", 1000, 3290, 20, 21, 20, false],
  ["it_11", 4, "FF-M1030-88", "pcs", 1, 0.62, 5000, 3, 90, true],
  ["it_12", 5, "KPC-FLX-50", "kg", 1, 6.1, 500, 4, 120, true],
  ["it_12", 2, "GGS-FLUX", "kg", 1, 6.4, 250, 5, 60, false],
  ["it_13", 5, "KPC-HCL33-IBC", "kg", 1, 0.95, 1000, 4, 120, true],
];
export const mappings: Mapping[] = mapSeeds.map(([itemId, sIdx, code, uom, conv, price, moq, lead, validDays, preferred], i) => {
  const it = items.find((x) => x.id === itemId)!;
  const sup = suppliers[sIdx - 1];
  return {
    id: `map_${(i + 1).toString().padStart(3, "0")}`, version: 1,
    itemId, supplierId: sup.id, supplierItemCode: code, purchaseUom: uom, conversion: conv,
    lastPriceMinor: Math.round(price * 100), currency: sup.currency, moq, leadTimeDays: lead,
    validTill: d(validDays), preferred,
    itemCode: it.code, itemName: it.name, baseUom: it.baseUom,
    supplierCode: sup.code, supplierName: sup.name, supplierStatus: sup.status,
    expired: false, updatedAt: createdAt,
    activity: [{ id: `ma_${i}`, at: createdAt, by: USERS.buyer.name, action: "Created" }],
  };
});
