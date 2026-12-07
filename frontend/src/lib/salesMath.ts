import type { Currency, QuotationLine } from "../types/quotation";

// Money maths shared by quotations, sales orders and later invoices.
// All amounts are integer minor units (fils, halalas, cents).
export const DEFAULT_VAT_PCT = 5;

export type LineInput = Pick<
  QuotationLine,
  "qty" | "unitPrice" | "discountPct" | "vatPct" | "unitCost"
>;
export interface LineTotals {
  gross: number;
  discount: number;
  net: number;
  vat: number;
  total: number;
  cost: number;
}
export interface DocumentTotals extends LineTotals {
  margin: number;
  marginPct: number | null;
}

export const finite = (value: number) => (Number.isFinite(value) ? value : 0);
const clampPct = (value: number) => Math.min(100, Math.max(0, finite(value)));
/** Major units → integer minor units (2 decimals). */
export const toMinor = (value: number) =>
  Math.round(Number((finite(value) * 100).toPrecision(15)));
const toMilli = (qty: number) =>
  Math.round(Number((finite(qty) * 1000).toPrecision(15)));

/** All money is integer minor units; each step rounds once. */
export function lineTotals(line: LineInput): LineTotals {
  const qty = toMilli(line.qty);
  const gross = Math.round((qty * toMinor(line.unitPrice)) / 1000);
  const discount = Math.round((gross * clampPct(line.discountPct)) / 100);
  const net = gross - discount;
  const vat = Math.round((net * clampPct(line.vatPct)) / 100);
  const cost = Math.round((qty * toMinor(line.unitCost)) / 1000);
  return { gross, discount, net, vat, total: net + vat, cost };
}

export function documentTotals(lines: LineInput[]): DocumentTotals {
  const sum = lines.map(lineTotals).reduce(
    (acc, line) => ({
      gross: acc.gross + line.gross,
      discount: acc.discount + line.discount,
      net: acc.net + line.net,
      vat: acc.vat + line.vat,
      total: acc.total + line.total,
      cost: acc.cost + line.cost,
    }),
    { gross: 0, discount: 0, net: 0, vat: 0, total: 0, cost: 0 },
  );
  return {
    ...sum,
    margin: sum.net - sum.cost,
    marginPct: marginPct(sum.net, sum.cost),
  };
}

export const marginPct = (net: number, cost: number) =>
  net > 0 ? ((net - cost) / net) * 100 : null;

export function sectionSubtotals<T extends LineInput & { section: string | null }>(
  lines: T[],
) {
  const groups = new Map<string, { lines: T[]; net: number }>();
  for (const line of lines) {
    const key = line.section ?? "";
    const group = groups.get(key) ?? { lines: [], net: 0 };
    group.lines.push(line);
    group.net += lineTotals(line).net;
    groups.set(key, group);
  }
  return [...groups].map(([section, group]) => ({ section, ...group }));
}

/** Converts an AED catalogue price into the quote currency (rate = AED per unit). */
export const fromAed = (aed: number, rate: number) =>
  rate > 0 ? Math.round((aed / rate) * 100) / 100 : aed;
/** Minor units in the quote currency → minor units in AED. */
export const toAedMinor = (minor: number, rate: number) => Math.round(minor * rate);

const ones = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
];
const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const scales = ["", "Thousand", "Million", "Billion", "Trillion"];
function belowThousand(value: number) {
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  const parts: string[] = [];
  if (hundreds) parts.push(`${ones[hundreds]} Hundred`);
  if (rest) {
    if (hundreds) parts.push("and");
    parts.push(
      rest < 20 ? ones[rest] : `${tens[Math.floor(rest / 10)]}${rest % 10 ? `-${ones[rest % 10]}` : ""}`,
    );
  }
  return parts.join(" ");
}
export function numberToWords(value: number): string {
  let rest = Math.floor(Math.abs(value));
  if (rest === 0) return "Zero";
  const parts: string[] = [];
  for (let scale = 0; rest > 0; scale += 1) {
    const chunk = rest % 1000;
    if (chunk) parts.unshift(`${belowThousand(chunk)}${scales[scale] ? ` ${scales[scale]}` : ""}`);
    rest = Math.floor(rest / 1000);
  }
  return parts.join(" ");
}
const currencyWords: Record<string, [string, string]> = {
  AED: ["UAE Dirhams", "Fils"],
  SAR: ["Saudi Riyals", "Halalas"],
  OMR: ["Omani Rials", "Baisa"],
  USD: ["US Dollars", "Cents"],
  INR: ["Indian Rupees", "Paise"],
  NGN: ["Nigerian Naira", "Kobo"],
  GHS: ["Ghanaian Cedis", "Pesewas"],
};
export function amountInWords(minor: number, currency: Currency) {
  const abs = Math.abs(minor);
  const [major, sub] = currencyWords[currency] ?? [currency, "Cents"];
  const fraction = abs % 100;
  return `${minor < 0 ? "Minus " : ""}${major} ${numberToWords(Math.floor(abs / 100))}${
    fraction ? ` and ${sub} ${numberToWords(fraction)}` : ""
  } Only`;
}

/** Kept for the Quotations module. */
export const quoteTotals = documentTotals;
export type QuoteTotals = DocumentTotals;
