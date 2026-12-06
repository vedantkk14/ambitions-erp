import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type RowSelectionState } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, Filter, Inbox, Plus, Search, SearchX, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { DataState } from "../../../components/ui/async-state";
import { Modal } from "../../../components/ui/dialog";
import { downloadRowsCsv } from "../../../lib/export";
import { cn } from "../../../lib/utils";
import { useDebounced } from "./Combobox";
import { useCountsQuery, useListQuery } from "../hooks/queries";
import { useSearchParams, navigate } from "../hooks/use-route";
import { useIsMobile } from "../hooks/use-media";
import type { ListParams } from "../api";
import type { Paginated } from "../types";
import { t } from "../i18n";

export interface ListColumn<T> {
  id: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** CSV value; omit to leave the column out of exports. */
  csv?: (row: T) => string;
  /** API ordering field; makes the header sortable. */
  sortKey?: string;
  align?: "end";
}
export interface ListFilter { key: string; label: string; options: { value: string; label: string }[] }
export interface StatusTab { value: string; label: string }

export interface DocListPageProps<T extends { id: string }> {
  queryKey: readonly unknown[];
  fetchList: (p: ListParams) => Promise<Paginated<T>>;
  fetchCounts?: (p: ListParams) => Promise<Record<string, number>>;
  title: string;
  icon: LucideIcon;
  kpis?: (counts: Record<string, number> | undefined, loading: boolean) => ReactNode;
  statusTabs?: StatusTab[];
  filters?: ListFilter[];
  columns: ListColumn<T>[];
  renderCard: (row: T) => ReactNode;
  /** Row navigation target; or use `onRowClick` (e.g. open a side sheet). */
  rowHref?: (row: T) => string;
  onRowClick?: (row: T) => void;
  /** URL param driven by the tabs (default `status`). */
  tabParam?: string;
  /** Row checkboxes + bulk bar (default true). */
  selectable?: boolean;
  /** Renders above the KPIs and receives the export action; hides the in-card Export button. */
  topBar?: (api: { exportCsv: () => Promise<void>; count: number }) => ReactNode;
  searchPlaceholder?: string;
  newHref?: string;
  newLabel?: string;
  emptyTitle: string;
  emptyBody?: string;
  csvName: string;
  bulkActions?: (rows: T[], clear: () => void) => ReactNode;
  toolbarExtra?: ReactNode;
  headerActions?: ReactNode;
  /** Fixed params merged into every request (e.g. `view`). */
  extraParams?: ListParams;
  /** Optional row grouping: header row inserted whenever the key changes. */
  groupBy?: (row: T) => { key: string; label: ReactNode };
  pageSize?: number;
  /** Replace the table body (e.g. a different entity on a special tab). */
  override?: ReactNode;
}

/**
 * Shared list page: KPI strip, status tabs with counts, debounced search, URL-synced
 * filters/sort/page, desktop table ↔ mobile cards, bulk select + CSV, and every
 * loading / empty / no-results / error state.
 */
export function DocListPage<T extends { id: string }>(props: DocListPageProps<T>) {
  const {
    queryKey, fetchList, fetchCounts, title, icon: Icon, kpis, statusTabs, filters = [], columns, renderCard,
    rowHref, newHref, newLabel, emptyTitle, emptyBody, csvName, bulkActions, toolbarExtra, headerActions,
    extraParams, groupBy, pageSize = 10, override, onRowClick, tabParam = "status", selectable = true, topBar, searchPlaceholder,
  } = props;
  const openRow = (r: T) => (onRowClick ? onRowClick(r) : rowHref && navigate(rowHref(r).slice(1)));
  const isMobile = useIsMobile();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get("q") ?? "");
  const debounced = useDebounced(search);
  const [sheet, setSheet] = useState(false);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [selectedRows, setSelectedRows] = useState<Record<string, T>>({});

  const status = params.get(tabParam) ?? "";
  const page = Number(params.get("page") ?? 1) || 1;
  const sort = params.get("sort") ?? "";
  const filterValues = Object.fromEntries(filters.map((f) => [f.key, params.get(f.key) ?? ""]));
  const activeFilterCount = filters.filter((f) => filterValues[f.key]).length;
  const hasFilters = !!(debounced || status || activeFilterCount);

  useEffect(() => {
    if ((params.get("q") ?? "") !== debounced) setParams({ q: debounced || null, page: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the debounced value
  }, [debounced]);

  const base: ListParams = { ...extraParams, search: debounced || undefined, ...Object.fromEntries(Object.entries(filterValues).filter(([, v]) => v)) };
  const listParams: ListParams = { ...base, [tabParam]: status || undefined, page, page_size: pageSize, ordering: sort || undefined };
  const list = useListQuery(queryKey, fetchList, listParams);
  const counts = useCountsQuery(queryKey, fetchCounts ?? (async () => ({})), base);

  // Selection is per filter set: clear when the query changes (not when paging).
  const filterSig = JSON.stringify(base) + status;
  useEffect(() => { setSelection({}); setSelectedRows({}); }, [filterSig]);

  const rows = list.data?.results ?? [];
  const count = list.data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(count / pageSize));

  const columnDefs = useMemo<ColumnDef<T>[]>(() => [
    ...(!selectable ? [] : [{
      id: "_select",
      header: ({ table }) => (
        <input type="checkbox" className="proc-check" aria-label={t("list.selectPage")}
          checked={table.getIsAllPageRowsSelected()} ref={(el) => { if (el) el.indeterminate = table.getIsSomePageRowsSelected(); }}
          onChange={table.getToggleAllPageRowsSelectedHandler()} />
      ),
      cell: ({ row }) => (
        <input type="checkbox" className="proc-check" aria-label={t("list.selectRow")} checked={row.getIsSelected()}
          onClick={(e) => e.stopPropagation()} onChange={row.getToggleSelectedHandler()} />
      ),
    } as ColumnDef<T>]),
    ...columns.map<ColumnDef<T>>((c) => ({ id: c.id, header: c.header, cell: ({ row }) => c.cell(row.original) })),
  ], [columns, selectable]);

  const table = useReactTable({
    data: rows,
    columns: columnDefs,
    getRowId: (r) => r.id,
    state: { rowSelection: selection },
    enableRowSelection: true,
    onRowSelectionChange: (updater) => {
      const next = typeof updater === "function" ? updater(selection) : updater;
      setSelection(next);
      setSelectedRows((prev) => {
        const out: Record<string, T> = {};
        for (const id of Object.keys(next)) if (next[id]) out[id] = prev[id] ?? rows.find((r) => r.id === id)!;
        return out;
      });
    },
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
  });

  const selected = Object.values(selectedRows).filter(Boolean);
  const clearSelection = () => { setSelection({}); setSelectedRows({}); };
  const clearFilters = () => {
    setSearch("");
    setParams({ q: null, [tabParam]: null, page: null, ...Object.fromEntries(filters.map((f) => [f.key, null])) });
  };

  async function exportCsv() {
    const exportRows = selected.length ? selected : (await fetchList({ ...listParams, page: 1, page_size: 1000 })).results;
    const cols = columns.filter((c) => c.csv);
    downloadRowsCsv(`ambitions-${csvName}`, cols.map((c) => c.header), exportRows.map((r) => cols.map((c) => c.csv!(r))));
  }

  const toggleSort = (key: string) => setParams({ sort: sort === key ? `-${key}` : sort === `-${key}` ? null : key, page: null });

  const filterControls = (
    <>
      {filters.map((f) => (
        <label key={f.key} className="proc-filter">
          <span className="sr-only">{f.label}</span>
          <select className="proc-select" value={filterValues[f.key]} onChange={(e) => setParams({ [f.key]: e.target.value || null, page: null })}>
            <option value="">{f.label}: {t("common.all")}</option>
            {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
      ))}
    </>
  );

  /* ---------- body ---------- */
  let body: ReactNode;
  if (override) body = override;
  else if (list.isPending) body = <ListSkeleton mobile={isMobile} cols={columns.length} />;
  else if (list.isError) body = <DataState error onRetry={() => list.refetch()} title={t("errors.loadList")} />;
  else if (count === 0 && hasFilters) {
    body = (
      <div className="proc-empty">
        <SearchX size={24} aria-hidden="true" />
        <p className="font-medium">{t("list.noResults")}</p>
        <p className="text-muted-foreground">{t("list.noResultsBody")}</p>
        <Button size="sm" variant="outline" onClick={clearFilters}><X size={13} />{t("list.clearFilters")}</Button>
      </div>
    );
  } else if (count === 0) {
    body = (
      <div className="proc-empty">
        <Inbox size={24} aria-hidden="true" />
        <p className="font-medium">{emptyTitle}</p>
        {emptyBody && <p className="text-muted-foreground">{emptyBody}</p>}
        {newHref && <Button size="sm" asChild><a href={newHref}><Plus size={13} />{newLabel}</a></Button>}
      </div>
    );
  } else if (isMobile) {
    body = (
      <ul className="proc-card-list" aria-busy={list.isFetching}>
        {rows.map((r) => (
          <li key={r.id} className={cn("proc-card-row", selection[r.id] && "is-selected")}>
            {selectable && <input type="checkbox" className="proc-check" aria-label={t("list.selectRow")} checked={!!selection[r.id]}
              onChange={() => table.getRow(r.id).toggleSelected()} />}
            {rowHref ? <a href={rowHref(r)} className="min-w-0 flex-1">{renderCard(r)}</a>
              : <button type="button" className="min-w-0 flex-1 text-start" onClick={() => openRow(r)}>{renderCard(r)}</button>}
          </li>
        ))}
      </ul>
    );
  } else {
    let lastGroup = "";
    body = (
      <div className="desktop-table proc-table" aria-busy={list.isFetching}>
        <table>
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((h) => {
                  const col = columns.find((c) => c.id === h.column.id);
                  const sk = col?.sortKey;
                  const dir = !sk ? undefined : sort === sk ? "ascending" as const : sort === `-${sk}` ? "descending" as const : undefined;
                  return (
                    <th key={h.id} scope="col" aria-sort={sk ? dir ?? "none" : undefined} className={cn(h.column.id === "_select" && "w-10", col?.align === "end" && "text-end")}>
                      {sk ? (
                        <button type="button" className="proc-sort" onClick={() => toggleSort(sk)}>
                          {flexRender(h.column.columnDef.header, h.getContext())}
                          {dir === "ascending" ? <ArrowUp size={11} /> : dir === "descending" ? <ArrowDown size={11} /> : null}
                        </button>
                      ) : flexRender(h.column.columnDef.header, h.getContext())}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => {
              const g = groupBy?.(row.original);
              const header = g && g.key !== lastGroup ? g : null;
              if (g) lastGroup = g.key;
              return (
                <Fragment key={row.id}>
                  {header && <tr className="proc-group-row"><td colSpan={columnDefs.length}>{header.label}</td></tr>}
                  <tr className={cn("proc-row", row.getIsSelected() && "is-selected")} tabIndex={onRowClick ? 0 : undefined}
                    onKeyDown={onRowClick ? (e) => { if (e.key === "Enter" && e.target === e.currentTarget) openRow(row.original); } : undefined}
                    onClick={(e) => {
                    if ((e.target as HTMLElement).closest("a,button,input,select")) return;
                    openRow(row.original);
                  }}>
                    {row.getVisibleCells().map((cell) => {
                      const col = columns.find((c) => c.id === cell.column.id);
                      return <td key={cell.id} className={cn(col?.align === "end" && "text-end tabular-nums")}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>;
                    })}
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="proc-page">
      {topBar?.({ exportCsv, count })}
      {kpis?.(counts.data, counts.isPending)}
      <section className="dashboard-card proc-list-card">
        <div className="proc-list-head">
          <div className="card-heading">
            <div><span className="card-icon"><Icon size={13} /></span><h2>{title}</h2>{list.data && <span className="count-chip">{count}</span>}</div>
          </div>
          <div className="proc-list-actions">
            {headerActions}
            {!topBar && <Button variant="outline" size="sm" onClick={() => void exportCsv()} disabled={!count}><Download size={13} />{selected.length ? t("list.exportSelected", { n: selected.length }) : t("list.export")}</Button>}
            {newHref && <Button size="sm" asChild className="max-md:!hidden"><a href={newHref}><Plus size={13} />{newLabel}</a></Button>}
          </div>
        </div>

        {statusTabs && (
          <div className="proc-tabs" role="toolbar" aria-label={t("list.statusFilter")}>
            {statusTabs.map((tab) => {
              const n = counts.data?.[tab.value || "all"];
              return (
                <button key={tab.value || "all"} type="button" aria-pressed={status === tab.value} className={cn("proc-tab", status === tab.value && "is-active")}
                  onClick={() => setParams({ [tabParam]: tab.value || null, page: null })}>
                  {tab.label}{n !== undefined && <span className="count-chip">{n}</span>}
                </button>
              );
            })}
          </div>
        )}

        <div className="proc-toolbar">
          <label className="table-search proc-search">
            <Search size={14} aria-hidden="true" />
            <span className="sr-only">{t("common.search")}</span>
            <input type="search" value={search} placeholder={searchPlaceholder ?? t("list.searchPlaceholder")} onChange={(e) => setSearch(e.target.value)} />
            {search && <button type="button" aria-label={t("common.clear")} onClick={() => setSearch("")}><X size={13} /></button>}
          </label>
          {toolbarExtra}
          {filters.length > 0 && (isMobile ? (
            <Button variant="outline" size="sm" onClick={() => setSheet(true)} className="proc-tap">
              <Filter size={13} />{t("list.filters")}{activeFilterCount > 0 && <span className="count-chip">{activeFilterCount}</span>}
            </Button>
          ) : filterControls)}
          {hasFilters && !isMobile && <Button variant="ghost" size="sm" onClick={clearFilters}><X size={13} />{t("list.clearFilters")}</Button>}
        </div>

        {selected.length > 0 && (
          <div className="proc-bulkbar" role="region" aria-label={t("list.bulk")}>
            <span>{t("list.selected", { n: selected.length })}</span>
            <div className="flex flex-wrap gap-2">
              {bulkActions?.(selected, clearSelection)}
              <Button size="sm" variant="ghost" onClick={clearSelection}>{t("list.clearSelection")}</Button>
            </div>
          </div>
        )}

        {body}

        {!override && count > 0 && (
          <nav className="proc-pagination" aria-label={t("list.pagination")}>
            <span>{t("list.range", { from: (page - 1) * pageSize + 1, to: Math.min(page * pageSize, count), count })}</span>
            <div className="flex items-center gap-1">
              <Button size="icon" variant="ghost" aria-label={t("list.prev")} disabled={!list.data?.previous} onClick={() => setParams({ page: String(page - 1) })}><ChevronLeft size={16} className="rtl:rotate-180" /></Button>
              <span className="px-2 text-[11px]">{page} / {pages}</span>
              <Button size="icon" variant="ghost" aria-label={t("list.next")} disabled={!list.data?.next} onClick={() => setParams({ page: String(page + 1) })}><ChevronRight size={16} className="rtl:rotate-180" /></Button>
            </div>
          </nav>
        )}
      </section>

      {newHref && <a href={newHref} className="mobile-fab proc-fab" aria-label={newLabel}><Plus size={24} /></a>}

      <Modal open={sheet} onOpenChange={setSheet} title={t("list.filters")} sheet>
        <div className="space-y-3">
          {statusTabs && (
            <label className="proc-field">
              <span>{t("list.status")}</span>
              <select className="proc-select" value={status} onChange={(e) => setParams({ [tabParam]: e.target.value || null, page: null })}>
                {statusTabs.map((s) => <option key={s.value || "all"} value={s.value}>{s.label}</option>)}
              </select>
            </label>
          )}
          {filters.map((f) => (
            <label key={f.key} className="proc-field">
              <span>{f.label}</span>
              <select className="proc-select" value={filterValues[f.key]} onChange={(e) => setParams({ [f.key]: e.target.value || null, page: null })}>
                <option value="">{t("common.all")}</option>
                {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          ))}
          <div className="proc-dialog-actions">
            <Button variant="outline" onClick={clearFilters}>{t("list.clearFilters")}</Button>
            <Button onClick={() => setSheet(false)}>{t("list.showResults", { n: count })}</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function ListSkeleton({ mobile, cols }: { mobile: boolean; cols: number }) {
  return (
    <div role="status" aria-label={t("common.loading")} className="space-y-3 px-5 py-4">
      {Array.from({ length: mobile ? 4 : 6 }, (_, i) => (
        <div key={i} className="flex gap-4">
          {Array.from({ length: mobile ? 1 : Math.min(cols, 6) }, (_, j) => <div key={j} className={cn("skeleton", mobile ? "h-16 w-full" : "h-5 flex-1")} />)}
        </div>
      ))}
      <span className="sr-only">{t("common.loading")}</span>
    </div>
  );
}

