import { useEffect, useMemo, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ArrowDown, ArrowUp, ChevronDown, Clock, Ellipsis, FileInput, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Modal } from "../../components/ui/dialog";
import { Combobox } from "../../components/ui/combobox";
import { DateRangePicker } from "../../components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { DataState } from "../../components/ui/async-state";
import { toast } from "../../components/ui/toast";
import { KpiCards, NoteDialog, Pagination, ProgressBar, Truncate } from "../../components/sales/ui";
import { useSalesOrderAction, useSalesOrderList, useSalesOrderLookups, useSalesOrderSummary } from "../../hooks/useSalesOrders";
import { useQuotationList } from "../../hooks/useQuotations";
import { useSession } from "../../lib/permissions";
import { go, replaceQuery, useHashRoute } from "../../lib/route";
import { addDays, dubaiToday, longDate, money } from "../../lib/formatters";
import { cn } from "../../lib/utils";
import { dispatchBlockReason } from "../../lib/salesOrderRules";
import { PAGE_SIZE } from "../../api/salesOrders";
import { type QuotationStatus } from "../../types/quotation";
import { useCurrencyCodes } from "../../hooks/useMasters";
import {
  orderStatusGroupLabels,
  orderStatusGroups,
  terminalOrderStatuses,
  type OrderStatusGroup,
  type SalesOrderListItem,
  type SalesOrderListParams,
} from "../../types/salesOrder";
import { base, DeliveryDate, LateBadge, SalesOrderStatusBadge } from "./shared";

const groups = Object.keys(orderStatusGroups) as OrderStatusGroup[];
const mainTabs: (OrderStatusGroup | "all")[] = ["all", "draft", "active", "on_hold", "dispatching", "completed"];
const filterKeys = { q: undefined, sp: undefined, from: undefined, to: undefined, dateBy: undefined, delayed: undefined, cur: undefined, project: undefined };

export function readOrderListParams(query: URLSearchParams): SalesOrderListParams {
  const status = query.get("status") ?? "all";
  return {
    q: query.get("q") ?? "",
    status: (groups as string[]).includes(status) ? (status as OrderStatusGroup) : "all",
    sp: query.get("sp") ?? "",
    dateBy: query.get("dateBy") === "delivery" ? "delivery" : "order",
    from: query.get("from") ?? "",
    to: query.get("to") ?? "",
    delayed: query.get("delayed") === "1",
    cur: query.get("cur") ?? "",
    project: query.get("project") ?? "",
    sort: query.get("sort") ?? "-orderDate",
    page: Math.max(1, Number.parseInt(query.get("page") ?? "1", 10) || 1),
  };
}

const sortable: Record<string, string> = { number: "SO no.", customer: "Customer", deliveryDate: "Delivery", grandTotal: "Grand total" };

export function SalesOrdersListPage({ onConvert }: { onConvert: () => void }) {
  const { query } = useHashRoute();
  const params = useMemo(() => readOrderListParams(query), [query]);
  const session = useSession();
  const list = useSalesOrderList(params);
  const summary = useSalesOrderSummary();
  const lookups = useSalesOrderLookups();
  const action = useSalesOrderAction();
  const [search, setSearch] = useState(params.q);
  const [cancelling, setCancelling] = useState<SalesOrderListItem | null>(null);
  useEffect(() => setSearch(params.q), [params.q]);
  useEffect(() => {
    if (search === params.q) return;
    const timer = setTimeout(() => replaceQuery({ q: search.trim() || undefined, page: undefined }), 300);
    return () => clearTimeout(timer);
  }, [search, params.q]);

  const canCreate = session.can("salesOrder.create");
  const canCancel = session.can("salesOrder.cancel");
  const today = dubaiToday();
  const weekEnd = addDays(today, 7);
  const filtersActive = Boolean(params.q || params.sp || params.from || params.to || params.delayed || params.cur || params.project);
  const setFilter = (values: Record<string, string | undefined>) => replaceQuery({ ...values, page: undefined });
  const clearAll = (status = false) => {
    setSearch("");
    replaceQuery({ ...filterKeys, ...(status ? { status: undefined } : {}), page: undefined });
  };
  const toggleSort = (field: string) => replaceQuery({ sort: params.sort === `-${field}` ? field : `-${field}`, page: undefined });
  const weekFilter = params.dateBy === "delivery" && params.from === today && params.to === weekEnd;

  const count = list.data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const page = Math.min(params.page, pages);
  const counts = list.data?.status_counts;
  const spName = lookups.data?.salespeople.find((p) => p.id === params.sp)?.name;

  const chips: { key: string; label: string; clear: Record<string, undefined> }[] = [];
  if (params.q) chips.push({ key: "q", label: `“${params.q}”`, clear: { q: undefined } });
  if (params.sp) chips.push({ key: "sp", label: `Salesperson: ${spName ?? params.sp}`, clear: { sp: undefined } });
  if (params.from || params.to)
    chips.push({
      key: "dates",
      label: `${params.dateBy === "delivery" ? "Delivery" : "Ordered"}: ${params.from ? longDate(params.from) : "…"} – ${params.to ? longDate(params.to) : "…"}`,
      clear: { from: undefined, to: undefined, dateBy: undefined },
    });
  if (params.delayed) chips.push({ key: "delayed", label: "Delayed", clear: { delayed: undefined } });
  if (params.cur) chips.push({ key: "cur", label: `Currency: ${params.cur}`, clear: { cur: undefined } });
  if (params.project) chips.push({ key: "project", label: `Project: ${params.project}`, clear: { project: undefined } });

  const cancelOrder = (order: SalesOrderListItem, note: string) =>
    action.mutate(
      { id: order.id, action: "cancel", user: session.user, note },
      {
        onSuccess: () => {
          setCancelling(null);
          toast({ title: "Order cancelled", description: `${order.number}. Reserved stock was released.` });
        },
        onError: (error) => toast({ title: "Couldn't cancel", description: error.message, tone: "error" }),
      },
    );

  return (
    <div className="space-y-5">
      <KpiCards
        query={summary}
        render={(data) => [
          {
            label: "Open order value",
            value: money(data.openValue, "AED", true),
            caption: `${data.openCount} open orders · in AED`,
            active: params.status === "active",
            onClick: () => setFilter({ status: params.status === "active" ? undefined : "active" }),
          },
          {
            label: "To dispatch this week",
            value: String(data.dispatchThisWeek),
            caption: "Delivery due in the next 7 days",
            active: weekFilter,
            onClick: () => setFilter(weekFilter ? { dateBy: undefined, from: undefined, to: undefined } : { dateBy: "delivery", from: today, to: weekEnd }),
          },
          {
            label: "Delayed",
            value: String(data.delayed),
            caption: data.delayed ? "Past delivery date, not fully dispatched" : "Everything on time",
            warning: data.delayed > 0,
            active: params.delayed,
            onClick: () => setFilter({ delayed: params.delayed ? undefined : "1" }),
          },
          {
            label: "On hold",
            value: String(data.onHoldCredit + data.onHoldAdvance),
            caption: `${data.onHoldCredit} credit · ${data.onHoldAdvance} awaiting advance`,
            warning: data.onHoldCredit + data.onHoldAdvance > 0,
            active: params.status === "on_hold",
            onClick: () => setFilter({ status: params.status === "on_hold" ? undefined : "on_hold" }),
          },
        ]}
      />

      <section className="dashboard-card !p-0 overflow-hidden" aria-label="Customer orders">
        <div className="space-y-4 px-4 pt-5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <div className="q-tabs q-tabs-fade min-w-0 flex-1 lg:flex-none" role="tablist" aria-label="Filter by status">
              {mainTabs.map((status) => (
                <button key={status} type="button" role="tab" aria-selected={params.status === status} onClick={() => setFilter({ status: status === "all" ? undefined : status })}>
                  {status === "all" ? "All" : orderStatusGroupLabels[status]}
                  <span className="count-chip">{counts ? (counts[status] ?? 0) : "–"}</span>
                </button>
              ))}
            </div>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant={params.status === "cancelled" ? "default" : "ghost"} className="h-11 shrink-0 rounded-full" aria-label="More statuses">
                  {params.status === "cancelled" ? `Cancelled · ${counts?.cancelled ?? 0}` : "More"}
                  <ChevronDown size={14} />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" className="dropdown-content">
                  <DropdownMenu.Item className="dropdown-item" onSelect={() => setFilter({ status: "cancelled" })}>
                    Cancelled <span className="count-chip ml-auto">{counts?.cancelled ?? 0}</span>
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="table-search !h-11 w-full min-w-0 md:w-auto md:min-w-[200px] md:flex-1">
              <Search size={15} aria-hidden="true" />
              <input className="!w-full !text-sm" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search orders…" aria-label="Search orders by SO no., customer, LPO or project" />
              {search && (
                <button type="button" aria-label="Clear search" className="-mr-1 p-1" onClick={() => setSearch("")}>
                  <X size={14} />
                </button>
              )}
            </label>
            <div className="w-[calc(50%-4px)] md:w-44">
              <Combobox
                id="filter-sp"
                label="Salesperson"
                items={lookups.data?.salespeople ?? []}
                value={params.sp || null}
                getKey={(p) => p.id}
                getLabel={(p) => p.name}
                onChange={(p) => setFilter({ sp: p.id })}
                placeholder="All salespeople"
              />
            </div>
            <div className="w-[calc(50%-4px)] md:w-56">
            <DateRangePicker
              label={params.dateBy === "delivery" ? "Delivery date" : "Order date"}
              value={{ from: params.from, to: params.to }}
              onChange={(range) => setFilter({ from: range.from || undefined, to: range.to || undefined })}
              header={
                <div className="q-tabs w-fit" role="radiogroup" aria-label="Date applies to">
                  {(["order", "delivery"] as const).map((by) => (
                    <button key={by} type="button" role="radio" aria-checked={params.dateBy === by} aria-selected={params.dateBy === by} onClick={() => replaceQuery({ dateBy: by === "order" ? undefined : by, page: undefined })}>
                      {by === "order" ? "Order date" : "Delivery date"}
                    </button>
                  ))}
                </div>
              }
            />
            </div>
            <button
              type="button"
              aria-pressed={params.delayed}
              onClick={() => setFilter({ delayed: params.delayed ? undefined : "1" })}
              className={cn(
                "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors",
                params.delayed ? "border-accent bg-accent/10 text-accent" : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              <Clock size={14} /> Delayed
            </button>
            <MoreFilters params={params} onApply={setFilter} />
          </div>

          {chips.length > 0 && (
            <div className="flex flex-wrap items-center gap-2" aria-label="Active filters">
              {chips.map((chip) => (
                <span key={chip.key} className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-1 pl-3 pr-1 text-xs font-medium">
                  <span className="truncate">{chip.label}</span>
                  <button
                    type="button"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-background"
                    aria-label={`Remove filter ${chip.label}`}
                    onClick={() => {
                      if (chip.key === "q") setSearch("");
                      setFilter(chip.clear);
                    }}
                  >
                    <X size={13} />
                  </button>
                </span>
              ))}
              <Button variant="ghost" size="sm" className="h-11" onClick={() => clearAll()}>Clear all</Button>
            </div>
          )}
        </div>

        <div className="mt-4">
          {list.isPending ? (
            <div className="space-y-3 px-6 pb-6" role="status" aria-label="Loading customer orders">
              {Array.from({ length: 6 }, (_, index) => <div key={index} className="skeleton h-12 w-full" />)}
            </div>
          ) : list.isError ? (
            <DataState error onRetry={() => list.refetch()} />
          ) : !count ? (
            filtersActive || params.status !== "all" ? (
              <div className="pb-6">
                <DataState title="No orders match your search or filters." />
                <div className="-mt-6 flex justify-center">
                  <Button variant="outline" className="h-11" onClick={() => clearAll(true)}>Clear search and filters</Button>
                </div>
              </div>
            ) : (
              <div className="pb-6">
                <DataState title="No orders yet." />
                {canCreate && (
                  <div className="-mt-6 flex flex-wrap justify-center gap-2">
                    <Button className="h-11" onClick={onConvert}><FileInput size={16} /> Convert a quotation</Button>
                    <Button variant="outline" className="h-11" onClick={() => go(`${base}/new`)}>New blank order</Button>
                  </div>
                )}
              </div>
            )
          ) : (
            <div className={list.isPlaceholderData ? "opacity-60 transition-opacity" : undefined}>
              <div className="desktop-table so-scroll">
                <table>
                  <colgroup>
                    <col className="w-[124px] lg:w-[136px]" />
                    <col />
                    <col className="hidden w-[124px] xl:table-column" />
                    <col className="w-[132px] lg:w-[150px]" />
                    <col className="hidden w-[170px] lg:table-column" />
                    <col className="w-[124px] lg:w-[140px]" />
                    <col className="w-[132px] lg:w-[156px]" />
                    <col className="w-[56px]" />
                  </colgroup>
                  <thead>
                    <tr>
                      <SortHeader field="number" params={params} onSort={toggleSort} />
                      <SortHeader field="customer" params={params} onSort={toggleSort} />
                      <th className="hidden xl:table-cell">LPO no.</th>
                      <SortHeader field="deliveryDate" params={params} onSort={toggleSort} />
                      <th className="hidden lg:table-cell">Dispatch progress</th>
                      <SortHeader field="grandTotal" params={params} onSort={toggleSort} className="text-right" />
                      <th>Status</th>
                      <th><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.results.map((order) => (
                      <tr key={order.id} className="q-row cursor-pointer" onClick={() => go(`${base}/${order.id}`)}>
                        <td>
                          <button type="button" className="order-link block whitespace-nowrap" onClick={(event) => { event.stopPropagation(); go(`${base}/${order.id}`); }}>
                            {order.number}
                          </button>
                          <span className="mt-0.5 block text-[11px] text-muted-foreground">{longDate(order.orderDate)}</span>
                        </td>
                        <td className="min-w-0">
                          <Truncate text={order.customerName} className="font-medium" />
                          <Truncate text={order.projectName} className="mt-0.5 text-[11px] text-muted-foreground" />
                        </td>
                        <td className="hidden xl:table-cell"><Truncate text={order.lpoNumber} /></td>
                        <td><DeliveryDate date={order.deliveryDate} delayed={order.delayed} daysLate={order.daysLate} /></td>
                        <td className="hidden lg:table-cell">
                          <ProgressBar value={order.dispatchedPct} label={`${order.number} dispatched`} />
                          <span className="mt-1 block truncate text-[11px] tabular-nums text-muted-foreground">{order.progressLabel}</span>
                        </td>
                        <td className="text-right"><span className="whitespace-nowrap font-medium tabular-nums">{money(order.grandTotal, order.currency)}</span></td>
                        <td className="overflow-hidden"><SalesOrderStatusBadge status={order.status} /></td>
                        <td className="!px-1 text-right">
                          <RowMenu
                            order={order}
                            canEdit={canCreate}
                            canCancel={(canCancel || (order.status === "draft" && canCreate)) && order.dispatchedPct === 0 && !terminalOrderStatuses.includes(order.status)}
                            onCancel={() => setCancelling(order)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="mobile-orders">
                {list.data.results.map((order) => (
                  <li key={order.id}>
                    <button type="button" className="mobile-order w-full text-left" onClick={() => go(`${base}/${order.id}`)}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold">{order.number}</span>
                        <SalesOrderStatusBadge status={order.status} />
                      </div>
                      <p className="mt-2 truncate text-sm font-medium">{order.customerName}</p>
                      <p className="mt-1 flex flex-wrap items-center text-xs text-muted-foreground">
                        Delivery {longDate(order.deliveryDate)}
                        <LateBadge days={order.daysLate} />
                      </p>
                      <div className="mt-3 flex items-center gap-2">
                        <ProgressBar value={order.dispatchedPct} label={`${order.number} dispatched`} />
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{order.progressLabel}</span>
                      </div>
                      <p className="q-amount mt-2 text-right text-sm font-semibold">{money(order.grandTotal, order.currency)}</p>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {!!count && <Pagination page={page} pageSize={PAGE_SIZE} count={count} noun="" onPage={(next) => replaceQuery({ page: next > 1 ? next : undefined })} />}
      </section>

      <NoteDialog
        key={cancelling?.id ?? "none"}
        open={!!cancelling}
        onOpenChange={(open) => !open && setCancelling(null)}
        title={`Cancel ${cancelling?.number ?? "order"}`}
        description="Reserved stock and planned dispatches are released. This can't be undone."
        confirmLabel="Cancel order"
        pending={action.isPending}
        onConfirm={(note) => cancelling && cancelOrder(cancelling, note)}
      />
    </div>
  );
}

function SortHeader({ field, params, onSort, className }: { field: string; params: SalesOrderListParams; onSort: (field: string) => void; className?: string }) {
  const sorted = params.sort.replace(/^-/, "") === field ? (params.sort.startsWith("-") ? "descending" : "ascending") : undefined;
  return (
    <th className={className} aria-sort={sorted}>
      <button type="button" className="q-sort" onClick={() => onSort(field)}>
        {sortable[field]}
        {sorted === "ascending" ? <ArrowUp size={11} /> : sorted === "descending" ? <ArrowDown size={11} /> : null}
      </button>
    </th>
  );
}

function MoreFilters({ params, onApply }: { params: SalesOrderListParams; onApply: (values: Record<string, string | undefined>) => void }) {
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(params.cur || "all");
  const currencyCodes = useCurrencyCodes();
  const [project, setProject] = useState(params.project);
  useEffect(() => {
    if (!open) return;
    setCur(params.cur || "all");
    setProject(params.project);
  }, [open, params.cur, params.project]);
  const active = Number(!!params.cur) + Number(!!params.project);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="h-11">
          <SlidersHorizontal size={14} /> More filters{active ? ` · ${active}` : ""}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-4">
        <div className="q-field">
          <label htmlFor="filter-cur">Currency</label>
          <Select value={cur} onValueChange={setCur}>
            <SelectTrigger id="filter-cur"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All currencies</SelectItem>
              {currencyCodes.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="q-field">
          <label htmlFor="filter-project">Project</label>
          <input id="filter-project" className="q-input" value={project} onChange={(event) => setProject(event.target.value)} placeholder="e.g. Al Maktoum" />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" className="h-11" onClick={() => { onApply({ cur: undefined, project: undefined }); setOpen(false); }}>Reset</Button>
          <Button className="h-11" onClick={() => { onApply({ cur: cur === "all" ? undefined : cur, project: project.trim() || undefined }); setOpen(false); }}>Apply</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function RowMenu({ order, canEdit, canCancel, onCancel }: { order: SalesOrderListItem; canEdit: boolean; canCancel: boolean; onCancel: () => void }) {
  const blocked = dispatchBlockReason(order.status);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon" className="h-11 w-11" aria-label={`Actions for ${order.number}`} onClick={(event) => event.stopPropagation()}>
          <Ellipsis size={16} />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className="dropdown-content max-w-[260px]" onClick={(event) => event.stopPropagation()}>
          <DropdownMenu.Item className="dropdown-item" onSelect={() => go(`${base}/${order.id}`)}>View</DropdownMenu.Item>
          {order.status === "draft" && canEdit && (
            <DropdownMenu.Item className="dropdown-item" onSelect={() => go(`${base}/${order.id}/edit`)}>Edit</DropdownMenu.Item>
          )}
          {canEdit && (
            <DropdownMenu.Item className="dropdown-item flex-col !items-start" disabled={!!blocked} onSelect={() => replaceQuery({ newDispatch: order.id })}>
              Create dispatch
              {blocked && <span className="text-[11px] font-normal text-muted-foreground">{blocked}</span>}
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item className="dropdown-item" onSelect={() => go(`${base}/${order.id}/print`)}>Print</DropdownMenu.Item>
          {canCancel && (
            <DropdownMenu.Item className="dropdown-item text-accent" onSelect={onCancel}>Cancel order</DropdownMenu.Item>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

const quoteParams = (status: QuotationStatus, q: string) => ({ q, status, sp: "", from: "", to: "", cur: "" as const, sort: "-date", page: 1 });

/** Lists approved and sent quotations that haven't expired or been converted yet. */
export function ConvertQuotationDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [search, setSearch] = useState("");
  const approved = useQuotationList(quoteParams("approved", search));
  const sent = useQuotationList(quoteParams("sent", search));
  const today = dubaiToday();
  const rows = [...(approved.data?.results ?? []), ...(sent.data?.results ?? [])]
    .filter((q) => !q.salesOrderRef && q.validUntil >= today)
    .sort((a, b) => b.number.localeCompare(a.number));
  const pending = approved.isPending || sent.isPending;
  const error = approved.isError || sent.isError;
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Convert a quotation" description="Approved or sent quotations that haven't expired. The order uses the latest revision.">
      <label className="table-search !h-11">
        <Search size={15} aria-hidden="true" />
        <input className="!w-full !text-sm" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search quote no., customer or project…" aria-label="Search quotations" />
      </label>
      <div className="mt-3 max-h-[50vh] overflow-y-auto">
        {pending ? (
          <div className="space-y-2" role="status" aria-label="Loading quotations">
            {[1, 2, 3].map((key) => <div key={key} className="skeleton h-14 w-full" />)}
          </div>
        ) : error ? (
          <DataState error onRetry={() => { void approved.refetch(); void sent.refetch(); }} />
        ) : !rows.length ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{search ? "No quotations match your search." : "No quotations are ready to convert."}</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((quote) => (
              <li key={quote.id}>
                <button
                  type="button"
                  className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-left hover:border-primary focus-visible:border-primary"
                  onClick={() => { onOpenChange(false); go(`${base}/new?quote=${quote.id}`); }}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">{quote.number}<span className="q-rev">Rev {quote.revision}</span></span>
                    <span className="block truncate text-xs text-muted-foreground">{quote.customerName} · {quote.projectName || "No project"}</span>
                  </span>
                  <span className="q-amount shrink-0 text-sm font-medium">{money(quote.grandTotal, quote.currency)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

/** Header actions shown next to the page title. */
export function OrderHeaderActions({ onConvert }: { onConvert: () => void }) {
  const session = useSession();
  if (!session.can("salesOrder.create")) return null;
  return (
    <>
      <Button variant="outline" className="h-11" onClick={onConvert}>
        <FileInput size={16} /> Convert quotation
      </Button>
      <Button className="h-11" onClick={() => go(`${base}/new`)}>
        <Plus size={16} /> New order
      </Button>
    </>
  );
}
