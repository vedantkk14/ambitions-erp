import type { ModuleOverview } from "../types";
export function downloadCsv(
  name: string,
  columns: string[],
  rows: ModuleOverview["rows"],
) {
  const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const csv = [
    columns,
    ...rows.map((r) => [r.id, r.name, r.detail, r.value, r.status]),
  ]
    .map((row) => row.map(escape).join(","))
    .join("\r\n");
  const url = URL.createObjectURL(
    new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `ambitions-${name.toLowerCase()}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
