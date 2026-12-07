import { useEffect, useMemo, useRef, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ArrowDown, ArrowUp, Check, Ellipsis, GripVertical, Lock, Plus, Search, X } from "lucide-react";
import { PageHeaderSlot } from "../components/layout/PageHeader";
import { Button } from "../components/ui/button";
import { Modal } from "../components/ui/dialog";
import { DataState } from "../components/ui/async-state";
import { toast } from "../components/ui/toast";
import { StatusBadge } from "../components/sales/ui";
import { MasterForm } from "../components/masters/MasterForm";
import { MasterName } from "../components/masters/SalesClassification";
import { ConversionsPanel } from "../components/masters/ConversionsPanel";
import { useMasterList, useMasterMutations } from "../hooks/useMasters";
import { ApiError } from "../api/http";
import { masterRegistry, type ExtraColumn, type MasterKey } from "../masters/registry";
import type { MasterRecord } from "../masters/types";
import { cn } from "../lib/utils";

type Tab = "active" | "inactive" | "all";
const tabLabels: Record<Tab, string> = { active: "Active", inactive: "Inactive", all: "All" };

function useDebounced<T>(value: T, ms = 300) {
  const [out, setOut] = useState(value);
  useEffect(() => { const t = setTimeout(() => setOut(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return out;
}

function Cell({ column, record }: { column: ExtraColumn; record: MasterRecord }) {
  const value = record[column.field];
  if (column.render === "bool") return value ? <Check size={16} className="text-positive" aria-label="Yes" /> : <span className="text-muted-foreground" aria-label="No">—</span>;
  if (column.render === "color")
    return <span className="flex items-center gap-2"><span className="h-3.5 w-3.5 rounded-full border border-border" style={{ background: String(value) }} aria-hidden="true" /><span className="font-mono text-xs">{String(value)}</span></span>;
  if (column.render === "ref") return <MasterName masterKey={column.ref!} id={value as number | null} />;
  if (column.render === "option") return <span className="capitalize">{String(value ?? "—").replace("_", " ")}</span>;
  const text = value === undefined || value === null || value === "" ? "" : String(value);
  return text ? <span className="block max-w-[260px] truncate" title={text}>{text}</span> : <span className="text-muted-foreground">—</span>;
}

export function MasterLookupPage({ masterKey }: { masterKey: MasterKey }) {
  const cfg = masterRegistry[masterKey];
  const isUom = masterKey === "uoms";
  const [view, setView] = useState<"records" | "conversions">("records");
  const [tab, setTab] = useState<Tab>("active");
  const [searchText, setSearchText] = useState("");
  const search = useDebounced(searchText);
  const list = useMasterList(masterKey, { search });
  const m = useMasterMutations(masterKey);
  const [editing, setEditing] = useState<MasterRecord | "new" | null>(null);
  const [deleting, setDeleting] = useState<MasterRecord | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);
  const busy = useRef(false);

  const all = list.data ?? [];
  const counts = { active: all.filter((r) => r.is_active).length, inactive: all.filter((r) => !r.is_active).length, all: all.length };
  const rows = useMemo(() => all.filter((r) => tab === "all" || (tab === "active") === r.is_active), [all, tab]);
  const canReorder = !search && !list.isPlaceholderData && rows.length > 1;

  const fail = (title: string) => (error: Error) => {
    const conflict = error instanceof ApiError && error.code === "version_conflict";
    toast({ tone: "error", title: conflict ? "Changed by someone else" : title, description: conflict ? "Reload the list and try again." : error.message });
    if (conflict) void list.refetch();
  };
  const run = (promise: Promise<unknown>, ok: string, title: string) => {
    if (busy.current) return;
    busy.current = true;
    promise.then(() => toast({ title: ok })).catch(fail(title)).finally(() => { busy.current = false; });
  };

  const move = (id: number, targetId: number) => {
    const ids = rows.map((r) => r.id);
    const from = ids.indexOf(id), to = ids.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    // Put the reordered visible rows back into the slots they occupied in the full list.
    const visible = new Set(rows.map((r) => r.id));
    const queue = [...ids];
    const full = all.map((r) => (visible.has(r.id) ? (queue.shift() as number) : r.id));
    run(m.reorder.mutateAsync(full), "Order saved", "Couldn’t reorder");
  };
  const step = (r: MasterRecord, delta: number) => {
    const target = rows[rows.findIndex((x) => x.id === r.id) + delta];
    if (target) move(r.id, target.id);
  };

  const canDelete = (r: MasterRecord) => !r.is_system && !r.is_default && r.usage_count === 0;
  const menu = (r: MasterRecord, index: number) => (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="icon-button" aria-label={`Actions for ${r.name}`}><Ellipsis size={18} /></button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className="dropdown-content min-w-44">
          <DropdownMenu.Item className="dropdown-item" onSelect={() => setEditing(r)}>Edit</DropdownMenu.Item>
          {r.is_active && !r.is_default && <DropdownMenu.Item className="dropdown-item" onSelect={() => run(m.setDefault.mutateAsync(r), `${r.name} is now the default`, "Couldn’t set default")}>Set as default</DropdownMenu.Item>}
          {r.is_active
            ? <DropdownMenu.Item className="dropdown-item data-[disabled]:opacity-50" disabled={r.is_system || r.is_default} onSelect={() => run(m.deactivate.mutateAsync(r), `${r.name} deactivated`, "Couldn’t deactivate")}>
                Deactivate{r.is_system ? " (system record)" : r.is_default ? " (set another default first)" : ""}
              </DropdownMenu.Item>
            : <DropdownMenu.Item className="dropdown-item" onSelect={() => run(m.activate.mutateAsync(r), `${r.name} activated`, "Couldn’t activate")}>Activate</DropdownMenu.Item>}
          {canReorder && index > 0 && <DropdownMenu.Item className="dropdown-item" onSelect={() => step(r, -1)}>Move up</DropdownMenu.Item>}
          {canReorder && index < rows.length - 1 && <DropdownMenu.Item className="dropdown-item" onSelect={() => step(r, 1)}>Move down</DropdownMenu.Item>}
          {canDelete(r) && <DropdownMenu.Item className="dropdown-item text-accent" onSelect={() => setDeleting(r)}>Delete</DropdownMenu.Item>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
  const badges = (r: MasterRecord) => (
    <>
      {r.is_default && <StatusBadge label="Default" tone="purple" />}
      {r.is_system && <span title="System record" className="inline-flex"><Lock size={13} className="text-muted-foreground" aria-label="System record" /></span>}
      <StatusBadge label={r.is_active ? "Active" : "Inactive"} tone={r.is_active ? "green" : "muted"} />
    </>
  );

  const empty = list.isSuccess && rows.length === 0;
  return (
    <div className="space-y-4">
      <PageHeaderSlot slot="actions">
        {view === "records" && <Button className="h-11" onClick={() => setEditing("new")}><Plus size={16} /> Add new</Button>}
      </PageHeaderSlot>
      <PageHeaderSlot slot="description"><p className="mt-1 max-w-2xl text-sm text-muted-foreground">{cfg.description}</p></PageHeaderSlot>

      {isUom && (
        <div className="q-tabs w-fit" role="tablist" aria-label="Units sections">
          {(["records", "conversions"] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}>{v === "records" ? "Units" : "Conversions"}</button>
          ))}
        </div>
      )}

      {view === "conversions" ? <ConversionsPanel /> : (
        <section className="dashboard-card !p-0 overflow-hidden" aria-label={cfg.label}>
          <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="q-tabs w-fit max-w-full" role="tablist" aria-label="Filter by status">
              {(Object.keys(tabLabels) as Tab[]).map((t) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
                  {tabLabels[t]}<span className="count-chip">{counts[t]}</span>
                </button>
              ))}
            </div>
            <label className="flex h-11 w-full items-center gap-2 rounded-full border border-border px-4 text-muted-foreground sm:w-72">
              <Search size={15} aria-hidden="true" />
              <input aria-label={`Search ${cfg.label}`} placeholder="Search code or name" className="min-w-0 flex-1 border-none bg-transparent text-sm text-foreground outline-none" value={searchText} onChange={(e) => setSearchText(e.target.value)} />
              {searchText && <button type="button" aria-label="Clear search" className="-mr-2 flex h-11 w-9 items-center justify-center" onClick={() => setSearchText("")}><X size={14} /></button>}
            </label>
          </div>

          {list.isLoading ? (
            <div className="space-y-2 px-4 pb-5 sm:px-6" role="status" aria-label="Loading"><span className="sr-only">Loading…</span>{[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-12 w-full" />)}</div>
          ) : list.isError ? (
            <DataState error onRetry={() => void list.refetch()} />
          ) : empty ? (
            <div className="pb-6">
              <DataState title={search || all.length ? "Nothing matches these filters." : `Add your first ${cfg.singular}.`} />
              {!search && !all.length && <div className="-mt-6 flex justify-center"><Button className="h-11" onClick={() => setEditing("new")}><Plus size={16} /> Add new</Button></div>}
            </div>
          ) : (
            <div className={cn(list.isFetching && "opacity-70 transition-opacity")}>
              <div className={cn("desktop-table hidden md:block", cfg.scroll && "overflow-x-auto [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap")}>
                <table>
                  <thead>
                    <tr>
                      <th className="w-12"><span className="sr-only">Order</span></th>
                      <th>Code</th><th>{cfg.nameLabel ?? "Name"}</th>
                      {cfg.extraColumns.map((c) => <th key={c.field} className={c.wide ? "hidden lg:table-cell" : undefined}>{c.label}</th>)}
                      <th>Status</th><th className="w-14"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, index) => (
                      <tr
                        key={r.id}
                        draggable={canReorder}
                        onDragStart={() => setDragId(r.id)}
                        onDragOver={(e) => { if (dragId !== null) { e.preventDefault(); setOverId(r.id); } }}
                        onDrop={() => { if (dragId !== null) move(dragId, r.id); setDragId(null); setOverId(null); }}
                        onDragEnd={() => { setDragId(null); setOverId(null); }}
                        className={cn(dragId === r.id && "opacity-40", overId === r.id && dragId !== r.id && "bg-primary/5")}
                      >
                        <td>
                          <span className={cn("flex h-11 w-8 items-center justify-center text-muted-foreground", canReorder ? "cursor-grab" : "opacity-30")} title={canReorder ? "Drag to reorder" : search ? "Clear the search to reorder" : undefined}>
                            <GripVertical size={16} aria-hidden="true" /><span className="sr-only">Drag to reorder</span>
                          </span>
                        </td>
                        <td><span className="font-mono text-xs">{r.code}</span></td>
                        <td><button type="button" className="min-h-11 text-left text-[12px] font-medium hover:underline" onClick={() => setEditing(r)}>{r.name}</button></td>
                        {cfg.extraColumns.map((c) => <td key={c.field} className={c.wide ? "hidden lg:table-cell" : undefined}><Cell column={c} record={r} /></td>)}
                        <td><span className="flex items-center gap-2">{badges(r)}</span></td>
                        <td>{menu(r, index)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="divide-y divide-border border-t border-border md:hidden">
                {rows.map((r, index) => (
                  <li key={r.id} className="flex items-start gap-2 px-3 py-3">
                    {canReorder && (
                      <div className="flex flex-col">
                        <button type="button" className="icon-button !h-11 !w-9" aria-label={`Move ${r.name} up`} disabled={index === 0} onClick={() => step(r, -1)}><ArrowUp size={15} /></button>
                        <button type="button" className="icon-button !h-11 !w-9" aria-label={`Move ${r.name} down`} disabled={index === rows.length - 1} onClick={() => step(r, 1)}><ArrowDown size={15} /></button>
                      </div>
                    )}
                    <button type="button" className="min-w-0 flex-1 py-1 text-left" onClick={() => setEditing(r)}>
                      <span className="block truncate text-sm font-medium">{r.name}</span>
                      <span className="font-mono text-xs text-muted-foreground">{r.code}</span>
                      <span className="mt-2 flex flex-wrap items-center gap-2">{badges(r)}</span>
                      {cfg.extraColumns.length > 0 && (
                        <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                          {cfg.extraColumns.map((c) => <span key={c.field} className="flex items-center gap-1.5">{c.label}: <Cell column={c} record={r} /></span>)}
                        </span>
                      )}
                    </button>
                    {menu(r, index)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <MasterForm masterKey={masterKey} open={editing !== null} record={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />
      <Modal open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={`Delete ${deleting?.name ?? ""}?`} description="This cannot be undone. Records that are in use cannot be deleted; deactivate them instead.">
        <div className="flex justify-end gap-2">
          <Button variant="outline" className="h-11" onClick={() => setDeleting(null)}>Keep</Button>
          <Button className="h-11" disabled={m.remove.isPending} onClick={() => deleting && run(m.remove.mutateAsync(deleting).finally(() => setDeleting(null)), `${deleting.name} deleted`, "Couldn’t delete")}>Delete</Button>
        </div>
      </Modal>
    </div>
  );
}
