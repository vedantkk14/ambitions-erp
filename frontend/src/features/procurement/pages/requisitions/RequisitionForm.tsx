import { useState } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import * as Tabs from "@radix-ui/react-tabs";
import { ArrowLeft } from "lucide-react";
import { Button } from "../../../../components/ui/button";
import { CardSkeleton, DataState } from "../../../../components/ui/async-state";
import { formatStockQty } from "../../../inventory/components";
import { PendingPurchase } from "../../../inventory/pages/PendingPurchase";
import { Combobox } from "../../components/Combobox";
import { DocForm } from "../../components/DocForm";
import { Banner, Field, FormSection } from "../../components/Field";
import { LineEditor } from "../../components/LineEditor";
import { MoneyInput } from "../../components/MoneyInput";
import { StatusChip } from "../../components/StatusChip";
import { navigate, useSearchParams } from "../../hooks/use-route";
import { formatDate, formatMoney } from "../../lib/format";
import { procurementPath } from "../../routes";
import { requisitionsApi, type LowStock, type PrPriority, type Requisition, type StockItem } from "./api";
import { isPast, PastChip, SourceChip, useLowStock, usePrItems, useRefreshPurchase, useRequisition } from "./shared";
import { t } from "./i18n";
import "../../../inventory/inventory.css";

const lineSchema = z.object({
  lineId: z.number().optional(),
  item_ref: z.string().min(1, "v.required"),
  qty: z.coerce.number().gt(0, "v.gt0"),
  required_by: z.string(),
  est_rate: z.number().nullable(),
  source: z.enum(["SHORTAGE", "LOW_STOCK", "MANUAL"]),
  shortage_qty: z.number(),
  notes: z.string(),
});
const schema = z.object({
  department: z.string().max(80),
  purpose: z.string(),
  priority: z.enum(["Normal", "High", "Urgent"]),
  lines: z.array(lineSchema).min(1, "v.atLeastOne"),
});
type Values = z.input<typeof schema>;
type Line = Values["lines"][number];

const newLine = (patch: Partial<Line> = {}): Line => ({ item_ref: "", qty: "" as unknown as number, required_by: "", est_rate: null, source: "MANUAL", shortage_qty: 0, notes: "", ...patch });
const defaults = (lines: Line[] = []): Values => ({ department: "", purpose: "", priority: "Normal" as PrPriority, lines });
const fromDoc = (pr: Requisition): Values => ({
  department: pr.department, purpose: pr.purpose, priority: pr.priority,
  lines: pr.lines.map((l) => newLine({ lineId: l.id, item_ref: l.item_ref, qty: l.qty, required_by: l.required_by ?? "", est_rate: l.est_rate, source: l.source === "LOW_STOCK" ? "LOW_STOCK" : "MANUAL", shortage_qty: l.shortage_qty, notes: l.notes })),
});

function ItemCell({ items, value, locked, onSelect, invalid }: { items: StockItem[]; value: string; locked: boolean; onSelect: (ref: string) => void; invalid: boolean }) {
  const [search, setSearch] = useState("");
  const item = items.find((i) => i.item_ref === value);
  const q = search.trim().toLowerCase();
  return (
    <div className="min-w-52">
      <Combobox<StockItem>
        value={item ?? null}
        display={(i) => `${i.sku} · ${i.name}`}
        onSelect={(i) => onSelect(i.item_ref)}
        onClear={() => onSelect("")}
        search={search}
        onSearch={setSearch}
        options={items.filter((i) => !q || `${i.sku} ${i.name}`.toLowerCase().includes(q)).slice(0, 8)}
        getKey={(i) => i.item_ref}
        placeholder={t("pr.pickItem")}
        invalid={invalid}
        disabled={locked}
        renderOption={(i) => <div className="min-w-0"><p className="truncate"><b className="font-medium">{i.sku}</b> {i.name}</p><p className="proc-stock-line is-compact"><StockText item={i} /></p></div>}
      />
      {item && <p className="proc-stock-line"><StockText item={item} /></p>}
    </div>
  );
}
const StockText = ({ item }: { item: StockItem }) => (
  <span>{t("pr.stock", { on: formatStockQty(item.on_hand, item.uom), locked: formatStockQty(item.locked, item.uom), free: formatStockQty(item.available, item.uom) })}</span>
);

/** Header fields and line editor, shared by manual, low-stock and edit. */
function LinesForm({ form, items, existing, draftKey, cancelHref, onReload }: {
  form: UseFormReturn<Values>; items: StockItem[]; existing?: Requisition; draftKey?: string; cancelHref: string; onReload?: () => void;
}) {
  const refresh = useRefreshPurchase();
  const lines = form.watch("lines") ?? [];
  const item = (ref: string) => items.find((i) => i.item_ref === ref);
  const total = lines.reduce((sum, l) => sum + Math.round((Number(l.qty) || 0) * (l.est_rate ?? 0)), 0);
  const unpriced = lines.filter((l) => l.est_rate == null).length;
  const set = <K extends keyof Line>(i: number, key: K, value: Line[K]) => form.setValue(`lines.${i}.${key}` as never, value as never, { shouldDirty: true, shouldValidate: form.formState.submitCount > 0 });

  return (
    <DocForm<Values, Values>
      form={form}
      draftKey={draftKey}
      cancelHref={cancelHref}
      submitLabel={t("pr.save")}
      onReload={onReload}
      onSubmit={async (v) => {
        const header = { department: v.department, purpose: v.purpose, priority: v.priority };
        const payload = v.lines.map((l) => ({
          id: l.lineId, item_ref: l.item_ref, qty: Number(l.qty), required_by: l.required_by || null, est_rate: l.est_rate,
          source: l.source === "SHORTAGE" ? undefined : l.source, notes: l.notes,
        }));
        const result = existing
          ? await requisitionsApi.update(existing.number, existing.version, header, payload)
          : await requisitionsApi.create(header, payload);
        await refresh();
        return result;
      }}
      onSuccess={(r) => navigate(procurementPath("requisitions", (r as Requisition).number))}
      totals={<p className="text-[12px]">{t("pr.total")} <b className="text-[15px] tabular-nums">{formatMoney(total)}</b>{unpriced > 0 && <span className="ms-2 text-muted-foreground">{t("pr.unpriced", { n: unpriced })}</span>}</p>}
    >
      <FormSection title={t("pr.details")}>
        <Field label={t("pr.department")}><input className="proc-input" {...form.register("department")} /></Field>
        <Field label={t("pr.priority")}>
          <select className="proc-select" {...form.register("priority")}>{["Normal", "High", "Urgent"].map((p) => <option key={p}>{p}</option>)}</select>
        </Field>
        <Field label={t("pr.purpose")} wide><textarea className="proc-input min-h-20 py-2" {...form.register("purpose")} /></Field>
      </FormSection>
      <section className="dashboard-card proc-form-section">
        <header className="proc-section-head"><div><h2>{t("pr.tabLines")}</h2></div></header>
        <LineEditor
          form={form}
          name="lines"
          addLabel={t("pr.addLine")}
          emptyText={t("pr.noLines")}
          newRow={() => newLine()}
          summary={(i) => {
            const l = lines[i];
            const found = l && item(l.item_ref);
            return (
              <>
                <p className="truncate font-medium">{found ? `${found.sku} · ${found.name}` : t("pr.pickRequired")}</p>
                <p className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
                  {formatStockQty(Number(l?.qty) || 0, found?.uom ?? "")} · {formatDate(l?.required_by || null)}
                  <SourceChip source={l?.source ?? "MANUAL"} /><PastChip date={l?.required_by} />
                </p>
              </>
            );
          }}
          fields={[
            { name: "item_ref", label: t("pr.item"), required: true, render: (i, invalid) => <ItemCell items={items} value={lines[i]?.item_ref ?? ""} locked={lines[i]?.source === "SHORTAGE"} invalid={invalid} onSelect={(ref) => set(i, "item_ref", ref)} /> },
            {
              name: "qty", label: t("pr.qty"), required: true, width: "150px",
              render: (i, invalid) => {
                const l = lines[i];
                const uom = item(l?.item_ref ?? "")?.uom ?? "";
                const diff = (Number(l?.qty) || 0) - (l?.shortage_qty ?? 0);
                return (
                  <div>
                    <div className="proc-input proc-affix">
                      <input type="number" step="any" min="0" inputMode="decimal" aria-label={`${t("pr.qty")} ${i + 1}`} aria-invalid={invalid || undefined} {...form.register(`lines.${i}.qty`)} />
                      <span className="text-muted-foreground">{uom}</span>
                    </div>
                    {!!l?.shortage_qty && diff > 0 && <StatusChip status="extra" tone="warning" label={t("pr.extra", { qty: formatStockQty(diff, uom) })} className="mt-1" />}
                    {!!l?.shortage_qty && diff < 0 && <StatusChip status="below" tone="danger" label={t("pr.below", { qty: formatStockQty(l.shortage_qty, uom) })} className="mt-1" />}
                  </div>
                );
              },
            },
            {
              name: "required_by", label: t("pr.requiredBy"), width: "150px",
              render: (i) => (
                <div>
                  <input type="date" className="proc-input" aria-label={`${t("pr.requiredBy")} ${i + 1}`} {...form.register(`lines.${i}.required_by`)} />
                  {isPast(lines[i]?.required_by) && <PastChip date={lines[i]?.required_by} />}
                </div>
              ),
            },
            { name: "est_rate", label: t("pr.rate"), width: "130px", render: (i) => <MoneyInput aria-label={`${t("pr.rate")} ${i + 1}`} value={lines[i]?.est_rate} onChange={(minor) => set(i, "est_rate", minor || null)} /> },
            { name: "source", label: t("pr.source"), width: "110px", render: (i) => <SourceChip source={lines[i]?.source ?? "MANUAL"} /> },
          ]}
        />
      </section>
    </DocForm>
  );
}

function LowStockPicker({ onUse }: { onUse: (rows: LowStock[]) => void }) {
  const query = useLowStock(true);
  const [picked, setPicked] = useState<string[]>([]);
  if (query.isPending) return <CardSkeleton />;
  if (query.isError) return <DataState error onRetry={() => query.refetch()} />;
  if (!query.data.length) return <div className="dashboard-card"><DataState title={t("pr.noLow")} /></div>;
  return (
    <section className="dashboard-card proc-list-card">
      <ul className="inv-stockcard">
        {query.data.map((r) => (
          <li key={r.item_ref} className="items-center">
            <label className="flex min-w-0 flex-1 items-center gap-3">
              <input type="checkbox" className="proc-check" aria-label={t("pr.selectItem", { name: r.sku })} checked={picked.includes(r.item_ref)}
                onChange={(e) => setPicked((p) => e.target.checked ? [...p, r.item_ref] : p.filter((x) => x !== r.item_ref))} />
              <span className="min-w-0"><span className="font-medium">{r.sku}</span> {r.name}
                <span className="block text-[11px] text-muted-foreground">{t("pr.lowLine", { free: formatStockQty(r.available, r.uom), order: formatStockQty(r.on_order, r.uom), reorder: formatStockQty(r.reorder_level, r.uom) })}</span>
              </span>
            </label>
            <b className="tabular-nums">{formatStockQty(r.qty, r.uom)}</b>
          </li>
        ))}
      </ul>
      <div className="proc-dialog-actions px-5 pb-5">
        <Button disabled={!picked.length} onClick={() => onUse(query.data.filter((r) => picked.includes(r.item_ref)))}>{t("pr.useSelected", { n: picked.length })}</Button>
      </div>
    </section>
  );
}

function NewRequisition({ items }: { items: StockItem[] }) {
  const [params, setParams] = useSearchParams();
  const tab = params.get("from") ?? "shortages";
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: defaults() });
  const [lowPicked, setLowPicked] = useState(false);
  const cancelHref = `#${procurementPath("requisitions")}`;

  const useRows = (rows: LowStock[]) => {
    form.reset({ ...defaults(), lines: rows.map((r) => newLine({ item_ref: r.item_ref, qty: r.qty, source: "LOW_STOCK" })) }, { keepDefaultValues: true });
    setLowPicked(true);
  };
  const change = (value: string) => {
    setParams({ from: value });
    setLowPicked(false);
    form.reset(defaults(value === "manual" ? [newLine()] : []));
  };

  return (
    <Tabs.Root value={tab} onValueChange={change} className="proc-page">
      <a href={cancelHref} className="proc-back"><ArrowLeft size={14} className="rtl:rotate-180" />{t("pr.title")}</a>
      <Tabs.List className="proc-tabs" aria-label={t("pr.new")}>
        {([["shortages", "pr.tab.shortages"], ["low", "pr.tab.low"], ["manual", "pr.tab.manual"]] as const).map(([value, label]) => (
          <Tabs.Trigger key={value} value={value} className="proc-tab">{t(label)}</Tabs.Trigger>
        ))}
      </Tabs.List>
      <Tabs.Content value="shortages"><PendingPurchase /></Tabs.Content>
      <Tabs.Content value="low">
        {lowPicked ? <LinesForm form={form} items={items} cancelHref={cancelHref} /> : <LowStockPicker onUse={useRows} />}
      </Tabs.Content>
      <Tabs.Content value="manual"><LinesForm form={form} items={items} cancelHref={cancelHref} draftKey="pr:new" /></Tabs.Content>
    </Tabs.Root>
  );
}

function EditRequisition({ pr, items, onReload }: { pr: Requisition; items: StockItem[]; onReload: () => void }) {
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: fromDoc(pr) });
  const href = `#${procurementPath("requisitions", pr.number)}`;
  if (!pr.actions.includes("edit")) return <div className="proc-page"><a href={href} className="proc-back">{pr.number}</a><Banner tone="warning">{t("pr.readOnly")}</Banner></div>;
  return (
    <div className="proc-page">
      <a href={href} className="proc-back"><ArrowLeft size={14} className="rtl:rotate-180" />{pr.number}</a>
      <LinesForm form={form} items={items} existing={pr} cancelHref={href} onReload={onReload} />
    </div>
  );
}

export function RequisitionFormPage({ id }: { id?: string }) {
  const items = usePrItems();
  const doc = useRequisition(id);
  const [reloads, setReloads] = useState(0);
  if (items.isPending || (id && doc.isPending)) return <div className="proc-page"><CardSkeleton /></div>;
  if (items.isError || doc.isError) return <div className="dashboard-card"><DataState error onRetry={() => { void items.refetch(); if (id) void doc.refetch(); }} /></div>;
  if (!id) return <NewRequisition items={items.data} />;
  return <EditRequisition key={reloads} pr={doc.data!} items={items.data} onReload={() => void doc.refetch().then(() => setReloads((n) => n + 1))} />;
}
