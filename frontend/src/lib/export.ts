import type { ModuleOverview } from "../types";

/** Generic CSV download (UTF-8 BOM so Excel opens Arabic/accents correctly). */
export function downloadRowsCsv(fileName: string, columns: string[], rows: string[][]) {
  const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const csv = [columns, ...rows].map((row) => row.map(escape).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName.endsWith(".csv") ? fileName : `${fileName}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

export function downloadCsv(name: string, columns: string[], rows: ModuleOverview["rows"]) {
  downloadRowsCsv(
    `ambitions-${name.toLowerCase()}`,
    columns,
    rows.map((r) => [r.id, r.name, r.detail, r.value, r.status]),
  );
}
