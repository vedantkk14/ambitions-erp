import { useEffect, useRef, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, Plus, Search } from "lucide-react";
import { PageHeaderSlot } from "../components/layout/PageHeader";
import { Button } from "../components/ui/button";
import { Sheet } from "../components/ui/sheet";
import { DataState } from "../components/ui/async-state";
import { toast } from "../components/ui/toast";
import { Field, StatusBadge } from "../components/sales/ui";
import { MasterSelect } from "../components/masters/MasterSelect";
import { MasterLookupPage } from "./MasterLookupPage";
import { itemApi, type ItemInput, type ItemRecord } from "../api/items";
import { ApiError } from "../api/http";
import { useMasterList } from "../hooks/useMasters";
import { money } from "../lib/formatters";
import { toMinor } from "../lib/salesMath";
import { replaceQuery, setLeaveGuard, useHashRoute } from "../lib/route";

const tabs = [
  { id: "items", label: "Items" },
  { id: "item-types", label: "Item types" },
  { id: "material-types", label: "Material types" },
] as const;
type TabId = (typeof tabs)[number]["id"];

/** One place for items and the two classifications they use. */
export function ItemsPage() {
  const { query } = useHashRoute();
  const wanted = query.get("tab");
  const tab: TabId = tabs.find((t) => t.id === wanted)?.id ?? "items";
  return (
    <div className="space-y-4">
      <div className="q-tabs w-fit max-w-full" role="tablist" aria-label="Item master sections">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => replaceQuery({ tab: t.id === "items" ? undefined : t.id })}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "items" ? <ItemList /> : <MasterLookupPage key={tab} masterKey={tab} />}
    </div>
  );
}

function ItemList() {
  const client = useQueryClient();
  const list = useQuery({ queryKey: ["items"], queryFn: itemApi.list });
  const types = useMasterList("item-types").data;
  const materials = useMasterList("material-types").data;
  const uoms = useMasterList("uoms").data;
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<ItemRecord | "new" | null>(null);
  // Items feed the quotation and order pickers and the "used in" counts, so refresh everything.
  const refresh = () => void client.invalidateQueries();
  const act = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    onSuccess: refresh,
    onError: (error) => toast({ tone: "error", title: "Couldn’t do that", description: error.message }),
  });

  const text = search.trim().toLowerCase();
  const rows = (list.data ?? []).filter((r) => !text || `${r.code} ${r.name}`.toLowerCase().includes(text));
  const typeName = (r: ItemRecord) => types?.find((t) => t.id === r.item_type)?.name ?? "—";
  const materialName = (r: ItemRecord) => materials?.find((m) => m.id === r.material_type)?.name ?? "—";
  const unit = (r: ItemRecord) => String(uoms?.find((u) => u.id === r.sales_uom)?.symbol ?? "");

  const menu = (r: ItemRecord) => (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="icon-button" aria-label={`Actions for ${r.name}`}><Ellipsis size={18} /></button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className="dropdown-content min-w-40">
          <DropdownMenu.Item className="dropdown-item" onSelect={() => setEditing(r)}>Edit</DropdownMenu.Item>
          <DropdownMenu.Item className="dropdown-item" onSelect={() => act.mutate(() => itemApi.setActive(r.id, !r.is_active))}>
            {r.is_active ? "Deactivate" : "Activate"}
          </DropdownMenu.Item>
          <DropdownMenu.Item className="dropdown-item text-accent" onSelect={() => window.confirm(`Delete ${r.name}?`) && act.mutate(() => itemApi.remove(r.id))}>
            Delete
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
  const badge = (r: ItemRecord) => <StatusBadge label={r.is_active ? "Active" : "Inactive"} tone={r.is_active ? "green" : "muted"} />;

  return (
    <>
      <PageHeaderSlot slot="actions">
        <Button className="h-11" onClick={() => setEditing("new")}><Plus size={16} /> Add item</Button>
      </PageHeaderSlot>
      <PageHeaderSlot slot="description">
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Products and services that can be quoted, ordered and stocked.</p>
      </PageHeaderSlot>
      <section className="dashboard-card !p-0 overflow-hidden" aria-label="Items">
        <div className="px-4 py-4 sm:px-6">
          <label className="flex h-11 w-full items-center gap-2 rounded-full border border-border px-4 text-muted-foreground sm:w-80">
            <Search size={15} aria-hidden="true" />
            <input aria-label="Search items" placeholder="Search code or name" className="min-w-0 flex-1 border-none bg-transparent text-sm text-foreground outline-none" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>
        {list.isLoading ? (
          <div className="space-y-2 px-4 pb-5 sm:px-6" role="status" aria-label="Loading items">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-12 w-full" />)}</div>
        ) : list.isError ? (
          <DataState error title={list.error.message} onRetry={() => void list.refetch()} />
        ) : !rows.length ? (
          <DataState title={text ? "Nothing matches your search." : "Add your first item."} />
        ) : (
          <>
            <div className="desktop-table hidden md:block">
              <table>
                <thead>
                  <tr>
                    <th>Code</th><th>Name</th><th>Type</th><th className="hidden lg:table-cell">Material</th>
                    <th>Unit</th><th className="text-right">Price</th><th>Status</th><th className="w-14"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td><span className="font-mono text-xs">{r.code}</span></td>
                      <td><button type="button" className="block min-h-11 max-w-[280px] truncate text-left text-[12px] font-medium hover:underline" onClick={() => setEditing(r)}>{r.name}</button></td>
                      <td>{typeName(r)}</td>
                      <td className="hidden lg:table-cell">{materialName(r)}</td>
                      <td>{unit(r)}</td>
                      <td className="text-right tabular-nums">{money(toMinor(Number(r.unit_price)), "AED")}</td>
                      <td>{badge(r)}</td>
                      <td>{menu(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-border border-t border-border md:hidden">
              {rows.map((r) => (
                <li key={r.id} className="flex items-start gap-2 px-4 py-3">
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEditing(r)}>
                    <span className="block truncate text-sm font-medium">{r.name}</span>
                    <span className="block text-xs text-muted-foreground">{r.code} · {typeName(r)} · {money(toMinor(Number(r.unit_price)), "AED")} / {unit(r)}</span>
                    <span className="mt-2 inline-block">{badge(r)}</span>
                  </button>
                  {menu(r)}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {editing !== null && <ItemForm record={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    </>
  );
}

interface Values {
  code: string; name: string; specification: string; item_type: number | null; material_type: number | null;
  base_uom: number | null; sales_uom: number | null; storage_condition: number | null; unit_price: string; unit_cost: string;
}

function ItemForm({ record, onClose, onSaved }: { record: ItemRecord | null; onClose: () => void; onSaved: () => void }) {
  const initial = useRef<Values>({
    code: record?.code ?? "", name: record?.name ?? "", specification: record?.specification ?? "",
    item_type: record?.item_type ?? null, material_type: record?.material_type ?? null,
    base_uom: record?.base_uom ?? null, sales_uom: record?.sales_uom ?? null,
    storage_condition: record?.storage_condition ?? null,
    unit_price: record?.unit_price ?? "", unit_cost: record?.unit_cost ?? "",
  });
  const [values, setValues] = useState(initial.current);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const dirty = JSON.stringify(values) !== JSON.stringify(initial.current);
  useEffect(() => {
    setLeaveGuard(dirty ? "Discard unsaved changes to this item?" : null);
    return () => setLeaveGuard(null);
  }, [dirty]);
  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };
  const save = useMutation({
    mutationFn: (data: ItemInput) => (record ? itemApi.update(record.id, data) : itemApi.create(data)),
    onSuccess: (item) => {
      toast({ title: `${item.name} saved` });
      setLeaveGuard(null);
      onSaved();
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.details && typeof error.details === "object") {
        setErrors(Object.fromEntries(Object.entries(error.details as Record<string, unknown>).map(([k, v]) => [k, Array.isArray(v) ? String(v[0]) : String(v)])));
      }
      toast({ tone: "error", title: "Couldn’t save", description: error.message });
    },
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const next: Record<string, string> = {};
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(values.code.trim())) next.code = "Use letters, digits, dash or dot; no spaces.";
    if (!values.name.trim()) next.name = "Name is required.";
    if (!values.item_type) next.item_type = "Choose an item type.";
    if (!values.sales_uom) next.sales_uom = "Choose a unit.";
    for (const key of ["unit_price", "unit_cost"] as const)
      if (!/^\d+(\.\d{1,2})?$/.test(values[key].trim())) next[key] = "Enter an amount, up to 2 decimals.";
    setErrors(next);
    if (Object.keys(next).length) return;
    save.mutate({
      ...values,
      code: values.code.trim(),
      name: values.name.trim(),
      item_type: values.item_type!,
      sales_uom: values.sales_uom!,
      base_uom: values.base_uom ?? values.sales_uom!,
      version: record?.version,
    });
  };
  const close = () => {
    if (dirty && !window.confirm("Discard unsaved changes to this item?")) return;
    onClose();
  };
  const text = (key: "code" | "name" | "unit_price" | "unit_cost", label: string, hint?: string) => (
    <Field label={label} htmlFor={`item-${key}`} error={errors[key]} hint={hint}>
      <input id={`item-${key}`} className="q-input" inputMode={key.startsWith("unit") ? "decimal" : undefined} value={values[key]} onChange={(e) => set(key, e.target.value)} />
    </Field>
  );
  const pick = (
    key: "item_type" | "material_type" | "sales_uom" | "base_uom" | "storage_condition",
    masterKey: "item-types" | "material-types" | "uoms" | "storage-conditions",
    label: string,
    optional = false,
    hint?: string,
  ) => (
    <Field label={label} htmlFor={`item-${key}`} error={errors[key]} hint={hint}>
      <MasterSelect masterKey={masterKey} id={`item-${key}`} clearable={optional} value={values[key]} onChange={(id) => set(key, id)} invalid={!!errors[key]} />
    </Field>
  );

  return (
    <Sheet
      open
      onOpenChange={(open) => !open && close()}
      title={record ? "Edit item" : "Add item"}
      description="These details fill the quotation line when the item is picked."
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" className="h-11" onClick={close}>Cancel</Button>
          <Button type="submit" form="item-form" className="h-11" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save item"}</Button>
        </div>
      }
    >
      <form id="item-form" onSubmit={submit} noValidate className="space-y-4">
        {text("code", "Item code *")}
        {text("name", "Name *")}
        <Field label="Specification" htmlFor="item-specification" hint="Printed under the item on quotations.">
          <textarea id="item-specification" rows={3} className="q-input h-auto py-2" value={values.specification} onChange={(e) => set("specification", e.target.value)} />
        </Field>
        {pick("item_type", "item-types", "Item type *", false, "Only sellable types appear on quotations.")}
        {pick("material_type", "material-types", "Material type", true)}
        {pick("sales_uom", "uoms", "Sales unit *")}
        {pick("base_uom", "uoms", "Stock unit", true, "Same as the sales unit if left empty.")}
        {pick("storage_condition", "storage-conditions", "Storage condition", true)}
        {text("unit_price", "Selling price (AED) *")}
        {text("unit_cost", "Cost (AED) *", "Used for margin and approval checks.")}
      </form>
    </Sheet>
  );
}
