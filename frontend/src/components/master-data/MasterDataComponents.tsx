import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronLeft, ChevronRight, Ellipsis, Inbox, X } from "lucide-react";
import { flexRender, type Table } from "@tanstack/react-table";
import { Button } from "../ui/button";

export function MasterDataPageLayout({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description: string;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="master-page">
      <nav className="master-breadcrumb" aria-label="Breadcrumb">
        <span>Master Data</span>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{title}</span>
      </nav>
      <div className="master-heading">
        <div>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}

export function MasterDataToolbar({ children }: { children: ReactNode }) {
  return <div className="master-toolbar">{children}</div>;
}

export function StatusIndicator({ active }: { active: boolean }) {
  return (
    <span className={`master-status ${active ? "is-active" : ""}`}>
      <span aria-hidden="true" />
      {active ? "Active" : "Inactive"}
    </span>
  );
}

export function EmptyState({
  filtered,
  onClear,
  recordName = "item type",
}: {
  filtered: boolean;
  onClear: () => void;
  recordName?: string;
}) {
  return (
    <div className="master-empty">
      <Inbox size={22} aria-hidden="true" />
      <strong>
        {filtered ? `No matching ${recordName}s` : `No ${recordName}s yet`}
      </strong>
      <span>
        {filtered
          ? "Try a different search or clear your filters."
          : `Add ${/^[aeiou]/i.test(recordName) ? "an" : "a"} ${recordName} to get started.`}
      </span>
      {filtered && (
        <Button variant="outline" size="sm" onClick={onClear}>
          Clear filters
        </Button>
      )}
    </div>
  );
}

export function ReusableDataTable<T>({
  table,
  empty,
}: {
  table: Table<T>;
  empty: ReactNode;
}) {
  return (
    <div className="master-table-scroll">
      <table className="master-table">
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => (
                <th
                  key={header.id}
                  scope="col"
                  aria-sort={
                    header.column.getIsSorted() === "asc"
                      ? "ascending"
                      : header.column.getIsSorted() === "desc"
                        ? "descending"
                        : undefined
                  }
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(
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
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {table.getRowModel().rows.length === 0 && empty}
    </div>
  );
}

export function Pagination<T>({ table }: { table: Table<T> }) {
  const count = table.getFilteredRowModel().rows.length;
  const { pageIndex, pageSize } = table.getState().pagination;
  const start = count ? pageIndex * pageSize + 1 : 0;
  const end = Math.min((pageIndex + 1) * pageSize, count);
  return (
    <div className="master-pagination">
      <span>
        Showing{" "}
        <strong>
          {start}–{end}
        </strong>{" "}
        of <strong>{count}</strong> {count === 1 ? "record" : "records"}
      </span>
      <div className="master-pagination-controls">
        <label>
          Rows per page{" "}
          <select
            aria-label="Rows per page"
            value={pageSize}
            onChange={(event) => table.setPageSize(Number(event.target.value))}
          >
            {[5, 10, 25, 50].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <span>
          Page {count ? pageIndex + 1 : 0} of {table.getPageCount()}
        </span>
        <button
          type="button"
          aria-label="Previous page"
          disabled={!table.getCanPreviousPage()}
          onClick={() => table.previousPage()}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          aria-label="Next page"
          disabled={!table.getCanNextPage()}
          onClick={() => table.nextPage()}
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}

export function RowActions({
  name,
  active,
  onView,
  onEdit,
  onToggle,
}: {
  name: string;
  active: boolean;
  onView: () => void;
  onEdit: () => void;
  onToggle: () => void;
}) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          className="master-row-action"
          aria-label={`Actions for ${name}`}
        >
          <Ellipsis size={18} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={5}
          className="dropdown-content master-action-menu"
        >
          <DropdownMenu.Item className="dropdown-item" onSelect={onView}>
            View Details
          </DropdownMenu.Item>
          <DropdownMenu.Item className="dropdown-item" onSelect={onEdit}>
            Edit
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className="dropdown-item" onSelect={onToggle}>
            {active ? "Deactivate" : "Activate"}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function RecordFormDrawer({
  open,
  title,
  description,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="master-drawer">
          <div className="master-drawer-head">
            <div>
              <Dialog.Title>{title}</Dialog.Title>
              <Dialog.Description>{description}</Dialog.Description>
            </div>
            <button
              type="button"
              className="master-row-action"
              aria-label="Close drawer"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
