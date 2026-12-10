import { useEffect, useMemo, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronRight, Download, Ellipsis, FileUp, MessageSquare, Phone, Plus, Search, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { DataState } from "../../components/ui/async-state";
import { Modal } from "../../components/ui/dialog";
import { Pagination, StatusBadge } from "../../components/sales/ui";
import { toast } from "../../components/ui/toast";
import { useMasterList } from "../../hooks/useMasters";
import { useEnquiryList, useEnquiryMutations } from "../../hooks/useEnquiries";
import { exportEnquiries, PAGE_SIZE } from "../../api/enquiries";
import { useSession } from "../../lib/permissions";
import { go, replaceQuery, useHashRoute } from "../../lib/route";
import { dubaiToday, money } from "../../lib/formatters";
import { cn } from "../../lib/utils";
import type { Enquiry, EnquiryListParams } from "../../types/enquiry";
import { ImportEnquiriesDialog } from "./ImportEnquiriesDialog";

const BASE = "crm/client-enquiries";
const FOLLOW_UPS = [["", "Any"], ["overdue", "Overdue"], ["today", "Today"], ["week", "Next 7 days"], ["none", "None set"]] as const;
const SORTS = [["-created", "Most recent"], ["created", "Oldest first"], ["followUp", "Next follow-up"], ["-activity", "Last activity"], ["name", "Name A–Z"]] as const;
const TONES = [
  "bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-200", "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200",
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200", "bg-slate-200 text-slate-700 dark:bg-slate-500/25 dark:text-slate-200",
];

function readParams(query: URLSearchParams): EnquiryListParams {
  return {
    q: query.get("q") ?? "", status: query.get("status") ?? "all", source: query.get("source") ?? "",
    followup: query.get("followup") ?? "", from: query.get("from") ?? "", to: query.get("to") ?? "", sort: query.get("sort") ?? "-created",
    page: Math.max(1, Number.parseInt(query.get("page") ?? "1", 10) || 1),
  };
}
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
const tone = (name: string) => TONES[[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % TONES.length];
const dubai = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", ...options });

export function followUpText(iso: string) {
  const day = dubai({ year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso)).split("/").reverse().join("-");
  const today = dubaiToday();
  const time = dubai({ hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));
  if (day === today) return `Today, ${time}`;
  const tomorrow = new Date(`${today}T00:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  if (day === tomorrow.toISOString().slice(0, 10)) return `Tomorrow, ${time}`;
  return `${dubai({ day: "numeric", month: "short" }).format(new Date(iso))}, ${time}`;
}
export function ago(iso: string) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  const days = Math.floor(minutes / 1440);
  return days < 28 ? `${days} day${days === 1 ? "" : "s"} ago` : dubai({ day: "numeric", month: "short" }).format(new Date(iso));
}
const whatsapp = (e: Enquiry) => `https://wa.me/${e.mobile.replace(/\D/g, "")}`;

function StatusPill({ e }: { e: Enquiry }) {
  return (
    <span className="status-badge" style={{ backgroundColor: `${e.statusColor}22`, color: e.statusColor }}>
      <i style={{ backgroundColor: e.statusColor }} />
      {e.statusName}
    </span>
  );
}
function FollowUp({ e }: { e: Enquiry }) {
  if (e.overdue) return <StatusBadge label={e.overdueDays ? `${e.overdueDays}d overdue` : "Overdue"} tone="red" />;
  if (!e.followUpAt) return <span className="text-muted-foreground">No follow-up</span>;
  return <span>{followUpText(e.followUpAt)}</span>;
}

export function EnquiriesListPage() {
  const { query } = useHashRoute();
  const params = useMemo(() => readParams(query), [query]);
  const session = useSession();
  const list = useEnquiryList(params);
  const statuses = useMasterList("enquiry-statuses", { activeOnly: true });
  const sources = useMasterList("enquiry-sources", { activeOnly: true });
  const m = useEnquiryMutations();
  const [search, setSearch] = useState(params.q);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState<Enquiry | null>(null);
  const [quoting, setQuoting] = useState<Enquiry | null>(null);
  useEffect(() => setSearch(params.q), [params.q]);
  useEffect(() => {
    if (search === params.q) return;
    const timer = setTimeout(() => replaceQuery({ q: search.trim(), page: undefined }), 300);
    return () => clearTimeout(timer);
  }, [search, params.q]);

  const canWrite = session.can("sales.enquiry.add");
  const canEdit = session.can("sales.enquiry.change");
  const canQuote = session.can("quotation.create");
  const canDelete = session.can("sales.enquiry.delete");
  const filtersActive = Boolean(params.q || params.source || params.followup || params.from || params.to);
  const setFilter = (values: Record<string, string | undefined>) => replaceQuery({ ...values, page: undefined });
  const clearFilters = () => { setSearch(""); replaceQuery({ q: undefined, source: undefined, followup: undefined, from: undefined, to: undefined, status: undefined, page: undefined }); };

  const count = list.data?.count ?? 0;
  const counts = list.data?.status_counts;
  const page = Math.min(params.page, Math.max(1, Math.ceil(count / PAGE_SIZE)));
  const fail = (title: string) => (error: Error) => toast({ tone: "error", title, description: error.message });

  const exportExcel = async () => {
    setExporting(true);
    try {
      const { page: _page, ...filters } = params;
      const rows = await exportEnquiries(filters);
      const XLSX = await import("xlsx");
      const sheet = XLSX.utils.json_to_sheet(rows.map((e) => ({
        "Enquiry no.": e.number, Name: e.name, Mobile: e.mobile, Email: e.email, Source: e.sourceName, Status: e.statusName,
        "Next follow-up": e.followUpAt ? followUpText(e.followUpAt) : "",
        "Proposed value (AED)": e.proposedValue / 100, Requirements: e.requirements, Created: e.createdAt.slice(0, 10), "Last activity": e.lastActivityAt.slice(0, 16).replace("T", " "),
      })));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, "Client enquiries");
      XLSX.writeFile(book, `client-enquiries-${dubaiToday()}.xlsx`);
    } catch (error) {
      toast({ tone: "error", title: "Couldn’t export", description: error instanceof Error ? error.message : undefined });
    } finally {
      setExporting(false);
    }
  };

  const convertOnly = (e: Enquiry) =>
    m.convert.mutate(e.id, { onSuccess: ({ customer }) => toast({ title: "Customer created", description: customer.name }), onError: fail("Couldn’t create the customer") });
  const menu = (e: Enquiry) => (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="icon-button" aria-label={`Actions for ${e.name}`}><Ellipsis size={18} /></button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className="dropdown-content min-w-48">
          {canEdit && <DropdownMenu.Item className="dropdown-item" onSelect={() => go(`${BASE}/${e.id}/edit`)}>Edit</DropdownMenu.Item>}
          {canQuote && (e.customerId || canWrite) && <DropdownMenu.Item className="dropdown-item" onSelect={() => (e.customerId ? go(`crm/quotations/new?enquiry=${e.id}`) : setQuoting(e))}>Create quotation</DropdownMenu.Item>}
          {e.quotationCount > 0 && <DropdownMenu.Item className="dropdown-item" onSelect={() => go(`crm/quotations?q=${e.number}`)}>View quotations ({e.quotationCount})</DropdownMenu.Item>}
          {canWrite && !e.customerId && <DropdownMenu.Item className="dropdown-item" onSelect={() => convertOnly(e)}>Convert to customer</DropdownMenu.Item>}
          {canEdit && (
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger className="dropdown-item flex items-center justify-between gap-6">Change status <ChevronRight size={14} /></DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent className="dropdown-content min-w-44" sideOffset={6}>
                  {(statuses.data ?? []).map((s) => (
                    <DropdownMenu.Item key={s.id} className="dropdown-item" disabled={s.id === e.statusId}
                      onSelect={() => m.status.mutate({ id: e.id, statusId: s.id }, { onSuccess: () => toast({ title: `${e.name} is now ${s.name}` }), onError: fail("Couldn’t change status") })}>
                      <span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: String(s.color ?? "#6B7280") }} />{s.name}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
          )}
          {canDelete && <DropdownMenu.Item className="dropdown-item text-accent" onSelect={() => setDeleting(e)}>Delete</DropdownMenu.Item>}
          {!canWrite && !canEdit && !canQuote && !canDelete && <DropdownMenu.Item className="dropdown-item" disabled>No actions for your role</DropdownMenu.Item>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
  const contact = (e: Enquiry) => (
    <span className="flex items-center gap-1">
      <a className="icon-button" href={`tel:+${e.mobile.replace(/\D/g, "")}`} aria-label={`Call ${e.name}`}><Phone size={17} /></a>
      <a className="icon-button" href={whatsapp(e)} target="_blank" rel="noreferrer" aria-label={`Message ${e.name} on WhatsApp`}><MessageSquare size={17} /></a>
    </span>
  );
  const person = (e: Enquiry) => (
    <span className="flex min-w-0 items-center gap-3">
      <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold", tone(e.name))} aria-hidden="true">{initials(e.name)}</span>
      <span className="min-w-0">
        <button type="button" className="block max-w-[220px] truncate text-left text-[13px] font-semibold hover:underline" onClick={() => canEdit && go(`${BASE}/${e.id}/edit`)}>{e.name}</button>
        <span className="block text-xs text-muted-foreground">{e.number} · {e.mobile}{e.customerId && <span className="ml-1.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200">Customer</span>}</span>
      </span>
    </span>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          {list.data && list.data.overdue_count > 0 ? (
            <button type="button" className="text-lg font-semibold text-accent hover:underline" onClick={() => setFilter({ followup: "overdue", status: undefined })}>
              {list.data.overdue_count} follow-up{list.data.overdue_count === 1 ? "" : "s"} overdue
            </button>
          ) : <p className="text-lg font-semibold">{list.data ? "No follow-ups overdue" : "Client enquiries"}</p>}
          <p className="text-sm text-muted-foreground">{list.data ? `${list.data.total} enquir${list.data.total === 1 ? "y" : "ies"}` : "Loading…"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-11" disabled={exporting || !count} onClick={() => void exportExcel()}><Download size={16} /> {exporting ? "Exporting…" : "Export as Excel"}</Button>
          {canWrite && <Button variant="outline" className="h-11" onClick={() => setImporting(true)}><FileUp size={16} /> Import from Excel</Button>}
          {canWrite && <Button className="h-11" onClick={() => go(`${BASE}/new`)}><Plus size={16} /> New client enquiry</Button>}
        </div>
      </div>

      <section className="dashboard-card !p-0 overflow-hidden" aria-label="Client enquiries">
        <div className="space-y-4 px-5 pt-5 sm:px-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
            <label className="table-search !h-11 sm:col-span-2 lg:min-w-[260px] lg:flex-1">
              <Search size={15} aria-hidden="true" />
              <input className="!w-full !text-sm" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, phone or email" aria-label="Search client enquiries" />
              {search && <button type="button" aria-label="Clear search" className="-mr-1 p-1" onClick={() => setSearch("")}><X size={14} /></button>}
            </label>
            <div className="q-field lg:w-40"><label htmlFor="f-source">Source</label>
              <select id="f-source" className="q-input" value={params.source} onChange={(e) => setFilter({ source: e.target.value })}>
                <option value="">Any source</option>
                {(sources.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></div>
            <div className="q-field lg:w-36"><label htmlFor="f-follow">Follow-up</label>
              <select id="f-follow" className="q-input" value={params.followup} onChange={(e) => setFilter({ followup: e.target.value })}>
                {FOLLOW_UPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select></div>
            <div className="q-field lg:w-40"><label htmlFor="f-from">Created from</label>
              <input id="f-from" type="date" className="q-input" value={params.from} max={params.to || undefined} onChange={(e) => setFilter({ from: e.target.value })} /></div>
            <div className="q-field lg:w-40"><label htmlFor="f-to">Created to</label>
              <input id="f-to" type="date" className="q-input" value={params.to} min={params.from || undefined} onChange={(e) => setFilter({ to: e.target.value })} /></div>
            <div className="q-field lg:w-40"><label htmlFor="f-sort">Sort</label>
              <select id="f-sort" className="q-input" value={params.sort} onChange={(e) => setFilter({ sort: e.target.value })}>
                {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select></div>
            {filtersActive && <Button variant="ghost" className="h-11" onClick={clearFilters}><X size={14} /> Clear filters</Button>}
          </div>
          <div className="q-tabs" role="tablist" aria-label="Filter by status">
            {[{ id: "all", name: "All" }, ...(statuses.data ?? []).map((s) => ({ id: String(s.id), name: s.name }))].map((s) => (
              <button key={s.id} type="button" role="tab" aria-selected={params.status === s.id} onClick={() => setFilter({ status: s.id === "all" ? undefined : s.id })}>
                {s.name}<span className="count-chip">{counts ? (counts[s.id] ?? 0) : "–"}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-5">
          {list.isPending ? (
            <div className="space-y-3 px-6 pb-6" role="status" aria-label="Loading enquiries">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton h-14 w-full" />)}</div>
          ) : list.isError ? (
            <DataState error onRetry={() => list.refetch()} />
          ) : !count ? (
            <div className="pb-6">
              <DataState title={filtersActive || params.status !== "all" ? "No enquiries match your search or filters." : "No client enquiries yet."} />
              <div className="-mt-6 flex justify-center">
                {filtersActive || params.status !== "all"
                  ? <Button variant="outline" className="h-11" onClick={clearFilters}>Clear search and filters</Button>
                  : canWrite && <Button className="h-11" onClick={() => go(`${BASE}/new`)}><Plus size={16} /> Add the first enquiry</Button>}
              </div>
            </div>
          ) : (
            <div className={list.isPlaceholderData ? "opacity-60 transition-opacity" : undefined}>
              <div className="desktop-table hidden md:block">
                <table>
                  <thead><tr>
                    <th>Client</th><th>Source</th><th>Status</th><th>Next follow-up</th>
                    <th className="text-right">Proposed value</th><th>Last activity</th><th className="w-36"><span className="sr-only">Actions</span></th>
                  </tr></thead>
                  <tbody>
                    {list.data!.results.map((e) => (
                      <tr key={e.id}>
                        <td>{person(e)}</td>
                        <td>{e.sourceName}</td>
                        <td><StatusPill e={e} /></td>
                        <td><FollowUp e={e} /></td>
                        <td className="text-right tabular-nums">{e.proposedValue ? money(e.proposedValue, "AED", true) : <span className="text-muted-foreground">—</span>}</td>
                        <td className="whitespace-nowrap text-muted-foreground">{ago(e.lastActivityAt)}</td>
                        <td><span className="flex items-center justify-end gap-1">{contact(e)}{menu(e)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="divide-y divide-border border-t border-border md:hidden">
                {list.data!.results.map((e) => (
                  <li key={e.id} className="space-y-2 px-4 py-3">
                    <div className="flex items-start justify-between gap-2">{person(e)}<span className="flex shrink-0 items-center">{contact(e)}{menu(e)}</span></div>
                    <div className="flex flex-wrap items-center gap-2 text-xs"><StatusPill e={e} /><span className="text-muted-foreground">{e.sourceName}</span><FollowUp e={e} /></div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {!!count && <Pagination page={page} pageSize={PAGE_SIZE} count={count} noun="enquiries" onPage={(next) => replaceQuery({ page: next > 1 ? next : undefined })} />}
      </section>

      <Modal open={!!quoting} onOpenChange={(o) => !o && setQuoting(null)} title="Create customer first?" description={`${quoting?.name ?? "This client"} isn't a customer yet. A quotation needs one, so we'll create the customer from this enquiry (name, phone and email) and then open the quotation.`}>
        <div className="flex justify-end gap-2">
          <Button variant="outline" className="h-11" onClick={() => setQuoting(null)}>Cancel</Button>
          <Button className="h-11" disabled={m.convert.isPending} onClick={() => quoting && m.convert.mutate(quoting.id, {
            onSuccess: () => { setQuoting(null); go(`crm/quotations/new?enquiry=${quoting.id}`); }, onError: fail("Couldn’t create the customer"),
          })}>{m.convert.isPending ? "Creating…" : "Create customer & quotation"}</Button>
        </div>
      </Modal>
      <ImportEnquiriesDialog open={importing} onOpenChange={setImporting} />
      <Modal open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={`Delete ${deleting?.number ?? ""}?`} description="This cannot be undone. If a quotation uses this enquiry, mark it Lost instead.">
        <div className="flex justify-end gap-2">
          <Button variant="outline" className="h-11" onClick={() => setDeleting(null)}>Keep</Button>
          <Button className="h-11" disabled={m.remove.isPending} onClick={() => deleting && m.remove.mutate(deleting.id, {
            onSuccess: () => toast({ title: `${deleting.number} deleted` }), onError: fail("Couldn’t delete"), onSettled: () => setDeleting(null),
          })}>Delete</Button>
        </div>
      </Modal>
    </div>
  );
}
