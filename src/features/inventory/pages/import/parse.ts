import { cleanText } from "../../lib/inventory";
import type { ReviewRow, RowIssue } from "../../types";

export const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 5000;
export const ACCEPT = ".xlsx,.xls,.csv";

export interface ParsedFile {
  file: File;
  headers: string[];
  rows: unknown[][];
  url: string;
}

export type ParseError = "type" | "size" | "empty" | "headerOnly" | "tooManyRows" | "unreadable";

/** Validate and parse a spreadsheet in the browser. SheetJS is loaded on demand. */
export async function parseSpreadsheet(file: File): Promise<ParsedFile | { error: ParseError }> {
  if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return { error: "type" };
  if (file.size > MAX_BYTES) return { error: "size" };
  if (file.size === 0) return { error: "empty" };
  try {
    const XLSX = await import("xlsx");
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) return { error: "empty" };
    // raw:false → formatted text ("1,250.5"); cleanNumber() normalises it later.
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: "", blankrows: false })
      .filter((r) => r.some((c) => cleanText(c) !== ""));
    if (aoa.length === 0) return { error: "empty" };
    if (aoa.length === 1) return { error: "headerOnly" };
    if (aoa.length - 1 > MAX_ROWS) return { error: "tooManyRows" };
    const [head, ...rows] = aoa;
    return { file, headers: head.map((h, i) => cleanText(h) || `Column ${i + 1}`), rows, url: URL.createObjectURL(file) };
  } catch {
    return { error: "unreadable" };
  }
}

export async function downloadTemplate() {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.aoa_to_sheet([
    ["SKU", "Material", "Type", "Spec", "Location", "Qty", "UOM", "Unit cost", "Reorder level"],
    ["RM-GIW-250", "GI wire 2.50 mm", "RM", "Zn 60 g/m², 500 kg coil", "WH-A", 14450, "kg", 3.42, 15000],
    ["FG-CL-50-18", "Chain link roll 50×50 mm, 1.8 m × 25 m", "FG", "GI 2.5 mm wire", "WH-B", 400, "roll", 185, 150],
  ]);
  const notes = XLSX.utils.aoa_to_sheet([
    ["Field", "Required", "Allowed values"],
    ["SKU", "Yes", "Matched case-insensitively against existing items"],
    ["Material", "Yes", "Item name"],
    ["Qty", "Yes", "Number ≥ 0 — the stock at this location"],
    ["UOM", "Yes", "kg, MT, pcs, roll, coil, bundle, m, sqm, set, L"],
    ["Location", "Yes", "WH-A, WH-B, YARD, STORE"],
    ["Type", "No", "RM, FG, Consumable, Spare"],
    ["Unit cost", "No", "AED per UOM"],
    ["Reorder level", "No", "Number; leave blank to skip low-stock alerts"],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Inventory");
  XLSX.utils.book_append_sheet(wb, notes, "Instructions");
  XLSX.writeFile(wb, "ambitions-inventory-import-template.xlsx");
}

/** Original columns + an "Error" column for every skipped row. */
export function errorRowsCsv(headers: string[], rows: unknown[][], review: ReviewRow[], describe: (i: RowIssue) => string): string {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["Line", ...headers, "Error"].map(esc).join(",")];
  review.forEach((r, i) => {
    if (r.kind === "error") lines.push([r.line, ...rows[i], r.errors.map(describe).join("; ")].map(esc).join(","));
  });
  return lines.join("\r\n");
}

export function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8;" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export const fileSize = (b: number) => (b >= 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
