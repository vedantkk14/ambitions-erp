import { useMemo, useState } from "react";
import {
  useReactTable,
  getCoreRowModel,
  getFilteredRowModel,
  flexRender,
  type ColumnDef,
} from "@tanstack/react-table";
import { ArrowDownToLine, Search } from "lucide-react";
import { useModuleOverview } from "../hooks/use-dashboard";
import type { Module, ModuleOverview } from "../types";
import { Button } from "../components/ui/button";
import { CardSkeleton, DataState } from "../components/ui/async-state";
import { YearAtAGlanceCard } from "../components/dashboard/YearAtAGlanceCard";
import { SalesFunnelCard } from "../components/dashboard/SalesFunnelCard";
import { CashOnHandCard } from "../components/dashboard/CashOnHandCard";
import { downloadCsv } from "../lib/export";
import type { WorkspaceAction } from "../components/layout/WorkspaceDialogs";
export function ModulePage({
  module,
  onAction,
}: {
  module: Exclude<Module, "Dashboard">;
  onAction: (a: WorkspaceAction) => void;
}) {
  const { data, isPending, isError, refetch } = useModuleOverview(module);
  const [filter, setFilter] = useState("");
  const columns = useMemo<ColumnDef<ModuleOverview["rows"][number]>[]>(
    () =>
      ["id", "name", "detail", "value", "status"].map((key, index) => ({
        accessorKey: key,
        header: data?.columns[index] ?? key,
      })),
    [data],
  );
  const table = useReactTable({
    data: data?.rows ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    state: { globalFilter: filter },
    onGlobalFilterChange: setFilter,
  });
  if (isPending)
    return (
      <div className="grid gap-5 md:grid-cols-3">
        <CardSkeleton />
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  if (isError || !data)
    return (
      <div className="dashboard-card">
        <DataState error onRetry={() => refetch()} />
      </div>
    );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">{data.description}</p>
        <Button
          variant="outline"
          onClick={() => downloadCsv(module, data.columns, data.rows)}
        >
          <ArrowDownToLine size={15} />
          Export CSV
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {data.metrics.map((metric) => (
          <section key={metric.label} className="dashboard-card">
            <p className="text-sm text-muted-foreground">{metric.label}</p>
            <p className="mt-4 text-3xl font-semibold tracking-tight">
              {metric.value}
            </p>
            <p className="mt-3 text-xs text-muted-foreground">
              {metric.detail}
            </p>
          </section>
        ))}
      </div>
      {module === "Reporting" && <YearAtAGlanceCard />}
      {module === "Sales" && (
        <SalesFunnelCard onBoard={() => onAction("pipeline")} />
      )}
      {module === "Accounting" && (
        <CashOnHandCard onPayments={() => onAction("payments")} />
      )}
      <section className="dashboard-card module-records">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
          <h2 className="font-semibold">
            {module === "Reporting"
              ? "Available reports"
              : `${module} overview`}
          </h2>
          <label className="table-search">
            <Search size={14} />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search records…"
              aria-label={`Search ${module.toLowerCase()} records`}
            />
          </label>
        </div>
        {table.getRowModel().rows.length ? (
          <>
            <div className="desktop-table">
              <table>
                <thead>
                  {table.getHeaderGroups().map((g) => (
                    <tr key={g.id}>
                      {g.headers.map((h) => (
                        <th key={h.id}>
                          {flexRender(
                            h.column.columnDef.header,
                            h.getContext(),
                          )}
                        </th>
                      ))}
                    </tr>
                  ))}
                </thead>
                <tbody>
                  {table.getRowModel().rows.map((r) => (
                    <tr key={r.id}>
                      {r.getVisibleCells().map((c) => (
                        <td key={c.id}>
                          {flexRender(c.column.columnDef.cell, c.getContext())}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-orders">
              {table.getRowModel().rows.map((r) => (
                <div className="mobile-order" key={r.id}>
                  <div className="flex justify-between text-sm font-medium">
                    <span>{r.original.id}</span>
                    <span className="text-positive">{r.original.status}</span>
                  </div>
                  <p className="mt-2 font-medium">{r.original.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {r.original.detail}
                  </p>
                  <p className="mt-3 text-sm">{r.original.value}</p>
                </div>
              ))}
            </div>
          </>
        ) : (
          <DataState title="No records match your search." />
        )}
      </section>
    </div>
  );
}
