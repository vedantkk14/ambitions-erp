import { useCurrencyCodes } from "../../hooks/useMasters";
import { useEffect, useMemo, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ArrowDown,
  ArrowUp,
  Ellipsis,
  FileText,
  Plus,
  Search,
  X,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { DataState } from "../../components/ui/async-state";
import { KpiCards, Pagination } from "../../components/sales/ui";
import { toast } from "../../components/ui/toast";
import { useQuotationAction, useQuotationList, useQuotationLookups, useQuotationSummary } from "../../hooks/useQuotations";
import { useSession } from "../../lib/permissions";
import { go, replaceQuery, useHashRoute } from "../../lib/route";
import { longDate, money } from "../../lib/formatters";
import { PAGE_SIZE } from "../../api/quotations";
import {
  quotationStatuses,
  statusLabels,
  type Currency,
  type QuotationListItem,
  type QuotationListParams,
  type QuotationStatus,
} from "../../types/quotation";
import { QuotationStatusBadge, Truncate, ValidUntil } from "./shared";

interface ColumnMeta {
  className?: string;
  sort?: string;
}
const base = "crm/quotations";

function readParams(query: URLSearchParams): QuotationListParams {
  const status = query.get("status") ?? "all";
  const cur = query.get("cur") ?? "";
  return {
    q: query.get("q") ?? "",
    status: (quotationStatuses as readonly string[]).includes(status) ? (status as QuotationStatus) : "all",
    sp: query.get("sp") ?? "",
    from: query.get("from") ?? "",
    to: query.get("to") ?? "",
    cur: /^[A-Z]{3}$/.test(cur) ? (cur as Currency) : "",
    sort: query.get("sort") ?? "-date",
    page: Math.max(1, Number.parseInt(query.get("page") ?? "1", 10) || 1),
  };
}

export function QuotationsListPage() {
  const { query } = useHashRoute();
  const params = useMemo(() => readParams(query), [query]);
  const session = useSession();
  const list = useQuotationList(params);
  const summary = useQuotationSummary();
  const lookups = useQuotationLookups();
  const action = useQuotationAction();
  const [search, setSearch] = useState(params.q);
  const currencyCodes = useCurrencyCodes();
  useEffect(() => setSearch(params.q), [params.q]);
  useEffect(() => {
    if (search === params.q) return;
    const timer = setTimeout(() => replaceQuery({ q: search.trim(), page: undefined }), 300);
    return () => clearTimeout(timer);
  }, [search, params.q]);

  const filtersActive = Boolean(params.q || params.sp || params.from || params.to || params.cur);
  const setFilter = (values: Record<string, string | undefined>) => replaceQuery({ ...values, page: undefined });
  const toggleSort = (field: string) =>
    replaceQuery({ sort: params.sort === `-${field}` ? field : `-${field}`, page: undefined });

  const duplicate = (id: string) =>
    action.mutate(
      { id, action: "duplicate", user: session.user },
      {
        onSuccess: (quote) => {
          toast({ title: "Quotation duplicated", description: `${quote.number} is a new draft.` });
          go(`${base}/${quote.id}/edit`);
        },
        onError: (error) => toast({ title: "Couldn't duplicate", description: error.message, tone: "error" }),
      },
    );

  const columns = useMemo<ColumnDef<QuotationListItem>[]>(
    () => [
      {
        id: "number",
        header: "Quote no.",
        meta: { sort: "number" },
        cell: ({ row }) => (
          <button
            type="button"
            className="order-link"
            onClick={(event) => {
              event.stopPropagation();
              go(`${base}/${row.original.id}`);
            }}
          >
            {row.original.number}
            <span className="q-rev">Rev {row.original.revision}</span>
          </button>
        ),
      },
      { id: "date", header: "Date", meta: { sort: "date", className: "hidden 2xl:table-cell" }, cell: ({ row }) => longDate(row.original.date) },
      {
        id: "customer",
        header: "Customer",
        meta: { sort: "customer" },
        cell: ({ row }) => (
          <div className="max-w-[200px] xl:max-w-[170px] 2xl:max-w-[220px]">
            <Truncate text={row.original.customerName} className="font-medium" />
            <span className="mt-0.5 block truncate text-[10px] text-muted-foreground xl:hidden">{row.original.projectName}</span>
          </div>
        ),
      },
      {
        id: "project",
        header: "Project",
        meta: { className: "hidden xl:table-cell" },
        cell: ({ row }) => <Truncate text={row.original.projectName} className="max-w-[160px] 2xl:max-w-[220px]" />,
      },
      { id: "salesperson", header: "Salesperson", meta: { className: "hidden 2xl:table-cell" }, cell: ({ row }) => row.original.salespersonName },
      {
        id: "validUntil",
        header: "Valid until",
        meta: { sort: "validUntil" },
        cell: ({ row }) => <ValidUntil date={row.original.validUntil} status={row.original.status} />,
      },
      {
        id: "grandTotal",
        header: "Grand total",
        meta: { sort: "grandTotal", className: "text-right" },
        cell: ({ row }) => (
          <span className="font-medium tabular-nums">{money(row.original.grandTotal, row.original.currency)}</span>
        ),
      },
      { id: "status", header: "Status", cell: ({ row }) => <QuotationStatusBadge status={row.original.status} /> },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => (
          <RowMenu
            quote={row.original}
            canEdit={session.can("quotation.edit")}
            canCreate={session.can("quotation.create")}
            onDuplicate={() => duplicate(row.original.id)}
          />
        ),
      },
    ],
    [session.user.role],
  );
  const table = useReactTable({
    data: list.data?.results ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualSorting: true,
  });

  const count = list.data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const page = Math.min(params.page, pages);
  const counts = list.data?.status_counts;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          Price, approve and track every quote, from first draft to confirmed order.
        </p>
        {session.can("quotation.create") && (
          <Button className="h-11" onClick={() => go(`${base}/new`)}>
            <Plus size={16} />
            New quotation
          </Button>
        )}
      </div>

      <KpiCards
        query={summary}
        render={(data) => [
          { label: "Open quotes value", value: money(data.openValue, "AED", true), caption: `${data.openCount} open quotations` },
          { label: "Pending approval", value: String(data.pendingApproval), caption: "Waiting for a manager" },
          {
            label: "Win rate · 90 days",
            value: data.winRate === null ? "—" : `${Math.round(data.winRate)}%`,
            caption: `${data.wonCount} won of ${data.decidedCount} decided`,
          },
          {
            label: "Expiring in 7 days",
            value: String(data.expiringSoon),
            caption: data.expiringSoon ? "Follow up before they lapse" : "Nothing expiring soon",
            warning: data.expiringSoon > 0,
          },
        ]}
      />

      <section className="dashboard-card !p-0 overflow-hidden" aria-labelledby="quotes-title">
        <div className="space-y-4 px-5 pt-5 sm:px-6">
          <div className="card-heading">
            <div>
              <span className="card-icon">
                <FileText size={14} />
              </span>
              <h2 id="quotes-title">Quotations</h2>
              <span className="count-chip">{counts?.all ?? "–"}</span>
            </div>
          </div>
          <div className="q-tabs" role="tablist" aria-label="Filter by status">
            {(["all", ...quotationStatuses] as const).map((status) => (
              <button
                key={status}
                type="button"
                role="tab"
                aria-selected={params.status === status}
                onClick={() => setFilter({ status: status === "all" ? undefined : status })}
              >
                {status === "all" ? "All" : statusLabels[status]}
                <span className="count-chip">{counts ? (counts[status] ?? 0) : "–"}</span>
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
            <label className="table-search !h-11 sm:col-span-2 lg:min-w-[260px] lg:flex-1">
              <Search size={15} aria-hidden="true" />
              <input
                className="!w-full !text-sm"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search quote no., customer or project…"
                aria-label="Search quotations"
              />
              {search && (
                <button type="button" aria-label="Clear search" className="-mr-1 p-1" onClick={() => setSearch("")}>
                  <X size={14} />
                </button>
              )}
            </label>
            <div className="q-field lg:w-44">
              <label htmlFor="filter-sp">Salesperson</label>
              <select id="filter-sp" className="q-input" value={params.sp} onChange={(event) => setFilter({ sp: event.target.value })}>
                <option value="">Everyone</option>
                {lookups.data?.salespeople.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="q-field lg:w-36">
              <label htmlFor="filter-cur">Currency</label>
              <select id="filter-cur" className="q-input" value={params.cur} onChange={(event) => setFilter({ cur: event.target.value })}>
                <option value="">All</option>
                {currencyCodes.map((currency) => (
                  <option key={currency}>{currency}</option>
                ))}
              </select>
            </div>
            <div className="q-field lg:w-40">
              <label htmlFor="filter-from">From</label>
              <input id="filter-from" type="date" className="q-input" value={params.from} max={params.to || undefined} onChange={(event) => setFilter({ from: event.target.value })} />
            </div>
            <div className="q-field lg:w-40">
              <label htmlFor="filter-to">To</label>
              <input id="filter-to" type="date" className="q-input" value={params.to} min={params.from || undefined} onChange={(event) => setFilter({ to: event.target.value })} />
            </div>
            {filtersActive && (
              <Button
                variant="ghost"
                className="h-11 sm:col-span-2 lg:col-span-1"
                onClick={() => {
                  setSearch("");
                  replaceQuery({ q: undefined, sp: undefined, from: undefined, to: undefined, cur: undefined, page: undefined });
                }}
              >
                <X size={14} />
                Clear filters
              </Button>
            )}
          </div>
        </div>

        <div className="mt-5">
          {list.isPending ? (
            <div className="space-y-3 px-6 pb-6" role="status" aria-label="Loading quotations">
              {Array.from({ length: 6 }, (_, index) => (
                <div key={index} className="skeleton h-11 w-full" />
              ))}
            </div>
          ) : list.isError ? (
            <DataState error onRetry={() => list.refetch()} />
          ) : !count ? (
            filtersActive || params.status !== "all" ? (
              <div className="pb-6">
                <DataState title="No quotations match your search or filters." />
                <div className="-mt-6 flex justify-center">
                  <Button variant="outline" className="h-11" onClick={() => { setSearch(""); replaceQuery({ q: undefined, sp: undefined, from: undefined, to: undefined, cur: undefined, status: undefined, page: undefined }); }}>
                    Clear search and filters
                  </Button>
                </div>
              </div>
            ) : (
              <div className="pb-6">
                <DataState title="No quotations yet." />
                {session.can("quotation.create") && (
                  <div className="-mt-6 flex justify-center">
                    <Button className="h-11" onClick={() => go(`${base}/new`)}>
                      <Plus size={16} />
                      Create your first quotation
                    </Button>
                  </div>
                )}
              </div>
            )
          ) : (
            <div className={list.isPlaceholderData ? "opacity-60 transition-opacity" : undefined}>
              <div className="desktop-table">
                <table>
                  <thead>
                    {table.getHeaderGroups().map((group) => (
                      <tr key={group.id}>
                        {group.headers.map((header) => {
                          const meta = header.column.columnDef.meta as ColumnMeta | undefined;
                          const sorted =
                            meta?.sort && params.sort.replace(/^-/, "") === meta.sort
                              ? params.sort.startsWith("-") ? "descending" : "ascending"
                              : undefined;
                          const label = flexRender(header.column.columnDef.header, header.getContext());
                          return (
                            <th key={header.id} className={meta?.className} aria-sort={sorted}>
                              {meta?.sort ? (
                                <button type="button" className="q-sort" onClick={() => toggleSort(meta.sort!)}>
                                  {label}
                                  {sorted === "ascending" ? <ArrowUp size={11} /> : sorted === "descending" ? <ArrowDown size={11} /> : null}
                                </button>
                              ) : (
                                label
                              )}
                            </th>
                          );
                        })}
                      </tr>
                    ))}
                  </thead>
                  <tbody>
                    {table.getRowModel().rows.map((row) => (
                      <tr key={row.id} className="q-row" onClick={() => go(`${base}/${row.original.id}`)}>
                        {row.getVisibleCells().map((cell) => (
                          <td key={cell.id} className={(cell.column.columnDef.meta as ColumnMeta | undefined)?.className}>
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mobile-orders">
                {list.data.results.map((quote) => (
                  <button key={quote.id} type="button" className="mobile-order" onClick={() => go(`${base}/${quote.id}`)}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold">
                        {quote.number}
                        <span className="q-rev">Rev {quote.revision}</span>
                      </span>
                      <QuotationStatusBadge status={quote.status} />
                    </div>
                    <p className="mt-2 truncate text-sm font-medium">{quote.customerName}</p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">{quote.projectName || "No project name"}</p>
                    <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
                      <span className="text-muted-foreground">
                        Valid until <ValidUntil date={quote.validUntil} status={quote.status} />
                      </span>
                      <span className="q-amount text-sm font-semibold">{money(quote.grandTotal, quote.currency)}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {!!count && (
          <Pagination page={page} pageSize={PAGE_SIZE} count={count} noun="quotations" onPage={(next) => replaceQuery({ page: next > 1 ? next : undefined })} />
        )}
      </section>
    </div>
  );
}

function RowMenu({
  quote,
  canEdit,
  canCreate,
  onDuplicate,
}: {
  quote: QuotationListItem;
  canEdit: boolean;
  canCreate: boolean;
  onDuplicate: () => void;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Actions for ${quote.number}`} onClick={(event) => event.stopPropagation()}>
          <Ellipsis size={16} />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className="dropdown-content" onClick={(event) => event.stopPropagation()}>
          <DropdownMenu.Item className="dropdown-item" onSelect={() => go(`${base}/${quote.id}`)}>
            View details
          </DropdownMenu.Item>
          {quote.status === "draft" && canEdit && (
            <DropdownMenu.Item className="dropdown-item" onSelect={() => go(`${base}/${quote.id}/edit`)}>
              Edit draft
            </DropdownMenu.Item>
          )}
          {canCreate && (
            <DropdownMenu.Item className="dropdown-item" onSelect={onDuplicate}>
              Duplicate
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item className="dropdown-item" onSelect={() => go(`${base}/${quote.id}/print`)}>
            Print / PDF preview
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
