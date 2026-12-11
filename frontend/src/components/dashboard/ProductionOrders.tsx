import { useMemo, useState } from "react";
import {
  Factory,
  Search,
  SlidersHorizontal,
  ChevronRight,
  ChevronDown,
} from "lucide-react";
import {
  useReactTable,
  getCoreRowModel,
  getFilteredRowModel,
  flexRender,
  type ColumnDef,
} from "@tanstack/react-table";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useProductionOrders } from "../../hooks/use-dashboard";
import type { ProductionOrder } from "../../types";
import { shortDate } from "../../lib/formatters";
export const dueText = (date: string) => (date ? shortDate(date) : "Not scheduled");
import { Button } from "../ui/button";
import { CardSkeleton, DataState } from "../ui/async-state";
import { cn } from "../../lib/utils";
export function StatusBadge({ status }: { status: ProductionOrder["status"] }) {
  return (
    <span
      className={cn(
        "status-badge",
        status === "In production"
          ? "status-production"
          : status === "Planned"
            ? "status-qc"
            : status === "Completed"
              ? "status-dispatched"
              : "status-delayed",
      )}
    >
      <i />
      {status}
    </span>
  );
}
export function ProductionOrders({
  onOrder,
  onViewAll,
}: {
  onOrder: (order: ProductionOrder) => void;
  onViewAll: () => void;
}) {
  const { data, isPending, isError, refetch } = useProductionOrders();
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState("All statuses");
  const columns = useMemo<ColumnDef<ProductionOrder>[]>(
    () => [
      {
        accessorKey: "id",
        header: "Work order",
        cell: (info) => (
          <button
            className="order-link"
            onClick={() => onOrder(info.row.original)}
          >
            {String(info.getValue())}
          </button>
        ),
      },
      {
        accessorKey: "client",
        header: "For",
        cell: (info) => (
          <div className="flex items-center gap-2.5">
            <span className="client-avatar">{info.row.original.initials}</span>
            <span className="font-medium">{String(info.getValue())}</span>
          </div>
        ),
      },
      { accessorKey: "product", header: "Product" },
      { accessorKey: "quantity", header: "Quantity" },
      {
        accessorKey: "due",
        header: "Due date",
        cell: (info) => (
          <span
            className={
              info.row.original.status === "Delayed" ? "text-accent" : ""
            }
          >
            {dueText(String(info.getValue()))}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: (info) => (
          <StatusBadge status={info.getValue() as ProductionOrder["status"]} />
        ),
      },
      {
        id: "open",
        header: "",
        cell: (info) => (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onOrder(info.row.original)}
            aria-label={`View order ${info.row.original.id}`}
          >
            <ChevronRight size={15} />
          </Button>
        ),
      },
    ],
    [onOrder],
  );
  const columnFilters = useMemo(
    () => (status === "All statuses" ? [] : [{ id: "status", value: status }]),
    [status],
  );
  const table = useReactTable({
    data: data ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    state: { globalFilter: filter, columnFilters },
    onGlobalFilterChange: setFilter,
  });
  if (isPending) return <CardSkeleton className="orders-card" />;
  if (isError)
    return (
      <section className="dashboard-card orders-card">
        <DataState error onRetry={() => refetch()} />
      </section>
    );
  return (
    <section
      className="dashboard-card orders-card"
      aria-labelledby="orders-title"
    >
      <div className="orders-heading">
        <div className="card-heading">
          <div>
            <span className="card-icon">
              <Factory size={14} />
            </span>
            <h2 id="orders-title">Recent work orders</h2>
            <span className="count-chip">{data?.length ?? 0}</span>
          </div>
        </div>
        <div className="orders-controls">
          <label className="table-search">
            <Search size={14} />
            <input
              aria-label="Search work orders"
              placeholder="Search work orders…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
            <kbd>/</kbd>
          </label>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button variant="outline" size="sm">
                <SlidersHorizontal size={13} />
                <span className="hidden sm:inline">
                  {status === "All statuses" ? "Filter" : status}
                </span>
                <ChevronDown size={11} />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" className="dropdown-content">
                <DropdownMenu.RadioGroup
                  value={status}
                  onValueChange={setStatus}
                >
                  {[
                    "All statuses",
                    "Planned",
                    "In production",
                    "On hold",
                    "Delayed",
                    "Completed",
                  ].map((s) => (
                    <DropdownMenu.RadioItem
                      key={s}
                      value={s}
                      className="dropdown-item"
                    >
                      <span className="w-3">{s === status ? "✓" : ""}</span>
                      {s}
                    </DropdownMenu.RadioItem>
                  ))}
                </DropdownMenu.RadioGroup>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      {table.getRowModel().rows.length ? (
        <>
          <div className="desktop-table">
            <table>
              <thead>
                {table.getHeaderGroups().map((group) => (
                  <tr key={group.id}>
                    {group.headers.map((header) => (
                      <th key={header.id}>
                        {flexRender(
                          header.column.columnDef.header,
                          header.getContext(),
                        )}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody>
                {table.getRowModel().rows.map((row) => (
                  <tr key={row.id}>
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id}>
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext(),
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mobile-orders">
            {table.getRowModel().rows.map((row) => (
              <button
                key={row.id}
                className="mobile-order"
                onClick={() => onOrder(row.original)}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{row.original.id}</span>
                  <StatusBadge status={row.original.status} />
                </div>
                <p className="mt-2 text-sm font-medium">
                  {row.original.client}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {row.original.product}
                </p>
                <div className="mt-3 flex justify-between text-xs text-muted-foreground">
                  <span>{row.original.quantity}</span>
                  <span>Due {dueText(row.original.due)}</span>
                </div>
              </button>
            ))}
          </div>
        </>
      ) : (
        <DataState title={data?.length ? "No work orders match your filters." : "No work orders yet. Plan one from a production request."} />
      )}
      <div className="orders-footer">
        <span>
          Showing {table.getRowModel().rows.length} of {data?.length ?? 0}{" "}
          recent work orders
        </span>
        <button onClick={onViewAll}>
          View all work orders
          <ChevronRight size={13} />
        </button>
      </div>
    </section>
  );
}
