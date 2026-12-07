import { useEffect, useRef, useState } from "react";
import { ArrowRightLeft, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "../ui/button";
import { Sheet } from "../ui/sheet";
import { Modal } from "../ui/dialog";
import { DataState } from "../ui/async-state";
import { toast } from "../ui/toast";
import { Field } from "../sales/ui";
import { MasterSelect } from "./MasterSelect";
import { ApiError } from "../../api/http";
import { useConversionMutations, useMasterList, useUomConversions, useUomConvert } from "../../hooks/useMasters";
import { setLeaveGuard } from "../../lib/route";
import { quantity } from "../../lib/formatters";
import type { UomConversion } from "../../masters/types";

const trim = (factor: string) => quantity(Number(factor));

function ConversionSheet({ record, open, onClose }: { record: UomConversion | null; open: boolean; onClose: () => void }) {
  const { create, update } = useConversionMutations();
  const uoms = useMasterList("uoms").data ?? [];
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const [factor, setFactor] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const busy = useRef(false);
  useEffect(() => {
    if (!open) return;
    setFrom(record?.from_uom ?? null); setTo(record?.to_uom ?? null); setFactor(record?.factor ? String(Number(record.factor)) : "");
    setErrors({});
  }, [open, record]);
  const dirty = open && (from !== (record?.from_uom ?? null) || to !== (record?.to_uom ?? null) || factor !== (record?.factor ? String(Number(record.factor)) : ""));
  useEffect(() => { setLeaveGuard(dirty ? "Discard unsaved changes to this record?" : null); return () => setLeaveGuard(null); }, [dirty]);
  const category = uoms.find((u) => u.id === from)?.category;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    const next: Record<string, string> = {};
    if (!from) next.from_uom = "Pick a unit.";
    if (!to) next.to_uom = "Pick a unit.";
    if (from && from === to) next.to_uom = "Pick two different units.";
    if (!(Number(factor) > 0)) next.factor = "Enter a number greater than 0.";
    setErrors(next);
    if (Object.keys(next).length) return;
    busy.current = true;
    try {
      const body = { from_uom: from!, to_uom: to!, factor: String(Number(factor)) };
      if (record) await update.mutateAsync({ id: record.id, ...body, version: record.version });
      else await create.mutateAsync(body);
      toast({ title: "Conversion saved" });
      setLeaveGuard(null);
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.code === "version_conflict") toast({ tone: "error", title: "Changed by someone else", description: "Close this and reload the list." });
      else if (error instanceof ApiError && error.details && typeof error.details === "object") {
        const mapped: Record<string, string> = {};
        for (const [k, v] of Object.entries(error.details as Record<string, unknown>)) mapped[k] = Array.isArray(v) ? String(v[0]) : String(v);
        setErrors(mapped);
      } else toast({ tone: "error", title: "Couldn’t save", description: error instanceof Error ? error.message : undefined });
    } finally { busy.current = false; }
  };
  const fromCode = uoms.find((u) => u.id === from)?.code;
  const toCode = uoms.find((u) => u.id === to)?.code;
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => { if (!next && (!dirty || window.confirm("Discard unsaved changes to this record?"))) { setLeaveGuard(null); onClose(); } }}
      title={record ? "Edit conversion" : "Add conversion"}
      description="One row works in both directions: 1 unit = factor × the other unit."
      footer={<div className="flex justify-end gap-2"><Button type="button" variant="outline" className="h-11" onClick={onClose}>Cancel</Button><Button type="submit" form="conv-form" className="h-11" disabled={create.isPending || update.isPending}>Save</Button></div>}
    >
      <form id="conv-form" onSubmit={save} noValidate className="space-y-4">
        <Field label="From unit *" htmlFor="cv-from" error={errors.from_uom}>
          <MasterSelect masterKey="uoms" id="cv-from" value={from} onChange={(id) => { setFrom(id); if (id !== from) setTo(null); }} invalid={!!errors.from_uom} />
        </Field>
        <Field label="To unit *" htmlFor="cv-to" error={errors.to_uom} hint={category ? `Only ${category} units.` : "Pick the first unit first."}>
          <MasterSelect masterKey="uoms" id="cv-to" value={to} disabled={!from} filter={(u) => u.id !== from && u.category === category} onChange={(id) => setTo(id)} invalid={!!errors.to_uom} />
        </Field>
        <Field label="Factor *" htmlFor="cv-factor" error={errors.factor} hint={fromCode && toCode && Number(factor) > 0 ? `1 ${fromCode} = ${trim(factor)} ${toCode}` : undefined}>
          <input id="cv-factor" className="q-input" inputMode="decimal" value={factor} onChange={(e) => { setFactor(e.target.value); setErrors((x) => ({ ...x, factor: "" })); }} />
        </Field>
      </form>
    </Sheet>
  );
}

function Tester() {
  const convert = useUomConvert();
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const [qty, setQty] = useState("1");
  const run = () => from && to && convert.mutate({ from, to, qty });
  return (
    <section className="dashboard-card space-y-3" aria-label="Convert a quantity">
      <h3 className="text-sm font-semibold">Try a conversion</h3>
      <div className="grid gap-3 sm:grid-cols-[110px_1fr_1fr_auto] sm:items-end">
        <Field label="Quantity" htmlFor="ct-qty"><input id="ct-qty" className="q-input" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        <Field label="From" htmlFor="ct-from"><MasterSelect masterKey="uoms" id="ct-from" value={from} onChange={setFrom} /></Field>
        <Field label="To" htmlFor="ct-to"><MasterSelect masterKey="uoms" id="ct-to" value={to} onChange={setTo} /></Field>
        <Button className="h-11" onClick={run} disabled={!from || !to || convert.isPending}><ArrowRightLeft size={15} /> Convert</Button>
      </div>
      <p className="min-h-5 text-sm" aria-live="polite">
        {convert.data && <><strong>{quantity(Number(convert.data.qty))} {convert.data.from}</strong> = <strong>{convert.data.rounded} {convert.data.to}</strong></>}
        {convert.error && <span className="text-accent">{convert.error.message}</span>}
      </p>
    </section>
  );
}

export function ConversionsPanel() {
  const list = useUomConversions();
  const { remove } = useConversionMutations();
  const [editing, setEditing] = useState<UomConversion | "new" | null>(null);
  const [deleting, setDeleting] = useState<UomConversion | null>(null);
  const rows = list.data ?? [];
  return (
    <div className="space-y-4">
      <section className="dashboard-card !p-0 overflow-hidden" aria-label="Unit conversions">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <p className="text-sm text-muted-foreground">Each row converts both ways.</p>
          <Button className="h-11" onClick={() => setEditing("new")}><Plus size={16} /> Add conversion</Button>
        </div>
        {list.isLoading ? (
          <div className="space-y-2 px-5 pb-5" role="status" aria-label="Loading conversions">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-11 w-full" />)}</div>
        ) : list.isError ? (
          <DataState error onRetry={() => void list.refetch()} />
        ) : rows.length === 0 ? (
          <DataState title="Add your first conversion, e.g. 1 TON = 1000 KG." />
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {rows.map((c) => (
              <li key={c.id} className="flex min-h-14 items-center gap-3 px-5 py-2">
                <span className="min-w-0 flex-1 text-sm"><strong>1 {c.from_code}</strong> = {trim(c.factor)} <strong>{c.to_code}</strong></span>
                <button type="button" className="icon-button" aria-label={`Edit ${c.from_code} to ${c.to_code}`} onClick={() => setEditing(c)}><Pencil size={16} /></button>
                <button type="button" className="icon-button" aria-label={`Delete ${c.from_code} to ${c.to_code}`} onClick={() => setDeleting(c)}><Trash2 size={16} /></button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Tester />
      <ConversionSheet record={editing === "new" ? null : editing} open={editing !== null} onClose={() => setEditing(null)} />
      <Modal open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title="Delete this conversion?" description={deleting ? `1 ${deleting.from_code} = ${trim(deleting.factor)} ${deleting.to_code}` : undefined}>
        <div className="flex justify-end gap-2">
          <Button variant="outline" className="h-11" onClick={() => setDeleting(null)}>Keep</Button>
          <Button className="h-11" disabled={remove.isPending} onClick={() => deleting && remove.mutate(deleting.id, { onSuccess: () => { toast({ title: "Conversion deleted" }); setDeleting(null); }, onError: (e) => toast({ tone: "error", title: "Couldn’t delete", description: e.message }) })}>Delete</Button>
        </div>
      </Modal>
    </div>
  );
}
