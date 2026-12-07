import { useEffect, useMemo, useRef, useState } from "react";
import { Lock, RotateCcw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Sheet } from "../ui/sheet";
import { Button } from "../ui/button";
import { Field } from "../sales/ui";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { toast } from "../ui/toast";
import { MasterSelect } from "./MasterSelect";
import { ApiError } from "../../api/http";
import { useMasterMutations, useMasterUsage } from "../../hooks/useMasters";
import { setLeaveGuard } from "../../lib/route";
import { cn } from "../../lib/utils";
import { masterRegistry, type ExtraField, type MasterKey } from "../../masters/registry";
import type { MasterRecord } from "../../masters/types";

type Values = Record<string, string | number | boolean>;

export function Switch({ checked, onChange, label, disabled, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; id?: string }) {
  return (
    <button
      id={id} type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("relative inline-flex h-11 w-14 shrink-0 items-center justify-center rounded-full disabled:opacity-50")}
    >
      <span className={cn("flex h-6 w-11 items-center rounded-full px-0.5 transition-colors", checked ? "bg-primary" : "bg-muted-foreground/30")}>
        <span className={cn("h-5 w-5 rounded-full bg-white shadow transition-transform", checked && "translate-x-5")} />
      </span>
    </button>
  );
}

function initialValues(masterKey: MasterKey, record: MasterRecord | null): Values {
  const cfg = masterRegistry[masterKey];
  const values: Values = {
    code: record?.code ?? "", name: record?.name ?? "", description: record?.description ?? "",
  };
  for (const f of cfg.extraFields) {
    const current = record?.[f.name];
    values[f.name] = (current ?? f.default ?? (f.type === "bool" ? false : "")) as string | number | boolean;
  }
  return values;
}

export function MasterForm({
  masterKey, record, open, onClose, onSaved,
}: { masterKey: MasterKey; record: MasterRecord | null; open: boolean; onClose: () => void; onSaved: (r: MasterRecord) => void }) {
  const cfg = masterRegistry[masterKey];
  const { create, update } = useMasterMutations(masterKey);
  const queryClient = useQueryClient();
  const usage = useMasterUsage(masterKey, record?.id);
  const initial = useMemo(() => initialValues(masterKey, record), [masterKey, record]);
  const [values, setValues] = useState<Values>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [conflict, setConflict] = useState(false);
  const submitting = useRef(false);
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const used = record ? (usage.data?.total ?? record.usage_count) : 0;
  const codeLocked = Boolean(record && (record.is_system || used > 0));
  const locked = (f: string) => Boolean(record?.is_system && (cfg.protectedFields ?? []).includes(f));

  useEffect(() => { setValues(initial); setErrors({}); setConflict(false); }, [initial]);
  useEffect(() => {
    if (open && dirty) setLeaveGuard("Discard unsaved changes to this record?");
    return () => setLeaveGuard(null);
  }, [open, dirty]);

  const set = (name: string, value: string | number | boolean) => {
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((e) => ({ ...e, [name]: "" }));
  };
  const close = () => {
    if (dirty && !window.confirm("Discard unsaved changes to this record?")) return;
    setLeaveGuard(null);
    onClose();
  };

  const validate = () => {
    const next: Record<string, string> = {};
    if (!record && !String(values.code).trim()) next.code = "Code is required.";
    else if (!codeLocked && !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(String(values.code).trim())) next.code = "Use letters, digits, dash, underscore or dot; no spaces.";
    if (!String(values.name).trim()) next.name = "Name is required.";
    for (const f of cfg.extraFields) {
      const v = values[f.name];
      if (f.required && (v === "" || v === undefined)) next[f.name] = "This field is required.";
      if (f.type === "number" && v !== "" && (!Number.isInteger(Number(v)) || Number(v) < (f.min ?? 0) || Number(v) > (f.max ?? 9999))) next[f.name] = `Enter a whole number from ${f.min ?? 0} to ${f.max ?? 9999}.`;
      if (f.type === "decimal" && v !== "" && !(Number(v) > 0)) next[f.name] = "Enter a number more than 0.";
      if (f.type === "color" && !/^#[0-9A-Fa-f]{6}$/.test(String(v))) next[f.name] = "Pick a colour.";
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting.current || !validate()) return;
    submitting.current = true;
    const body: Record<string, unknown> = { name: String(values.name).trim(), description: String(values.description).trim() };
    if (!codeLocked) body.code = String(values.code).trim();
    for (const f of cfg.extraFields) {
      if (locked(f.name)) continue;
      const v = values[f.name];
      body[f.name] = f.type === "number" ? Number(v) : f.type === "ref" && v === "" ? null : v;
    }
    try {
      const saved = record
        ? await update.mutateAsync({ id: record.id, data: { ...body, version: record.version } })
        : await create.mutateAsync(body);
      toast({ title: record ? `${saved.name} updated` : `${saved.name} added` });
      setLeaveGuard(null);
      onSaved(saved);
    } catch (error) {
      if (error instanceof ApiError && error.code === "version_conflict") setConflict(true);
      else if (error instanceof ApiError && error.details && typeof error.details === "object") {
        const mapped: Record<string, string> = {};
        for (const [k, v] of Object.entries(error.details as Record<string, unknown>)) mapped[k] = Array.isArray(v) ? String(v[0]) : String(v);
        setErrors(Object.keys(mapped).length ? mapped : { form: error.message });
      } else toast({ tone: "error", title: "Couldn’t save", description: error instanceof Error ? error.message : undefined });
    } finally {
      submitting.current = false;
    }
  };
  const pending = create.isPending || update.isPending;

  const renderExtra = (f: ExtraField) => {
    const id = `mf-${f.name}`;
    const disabled = locked(f.name);
    const value = values[f.name];
    if (f.type === "bool")
      return (
        <div key={f.name} className="flex items-center justify-between gap-3 rounded-2xl border border-border px-4">
          <div className="min-w-0 py-2">
            <label htmlFor={id} className="text-sm font-medium">{f.label}</label>
            {f.help && <p className="q-hint">{f.help}</p>}
          </div>
          <Switch id={id} label={f.label} checked={Boolean(value)} onChange={(v) => set(f.name, v)} />
        </div>
      );
    return (
      <Field key={f.name} label={f.label + (f.required ? " *" : "")} htmlFor={id} error={errors[f.name]} hint={disabled ? "Locked on system records." : f.help}>
        {f.type === "ref" ? (
          <MasterSelect
            masterKey={f.ref!} id={id} label={f.label} clearable={!f.required} placeholder="Select…"
            value={value === "" ? null : Number(value)}
            filter={f.parent ? (r) => r[f.parent!] === values[f.parent!] : undefined}
            onChange={(next) => {
              set(f.name, next ?? "");
              // A new parent makes the dependent choice invalid.
              for (const child of cfg.extraFields) if (child.parent === f.name && next !== value) set(child.name, "");
            }}
          />
        ) : f.type === "textarea" ? (
          <textarea id={id} rows={3} className="q-input h-auto py-2" value={String(value)} onChange={(e) => set(f.name, e.target.value)} />
        ) : f.type === "select" ? (
          <Select value={String(value)} onValueChange={(v) => set(f.name, v)} disabled={disabled}>
            <SelectTrigger id={id} aria-label={f.label}><SelectValue /></SelectTrigger>
            <SelectContent>{f.options!.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
          </Select>
        ) : f.type === "color" ? (
          <div className="flex items-center gap-3">
            <input id={id} type="color" aria-label={f.label} className="h-11 w-14 cursor-pointer rounded-xl border border-border bg-transparent p-1" value={String(value)} onChange={(e) => set(f.name, e.target.value.toUpperCase())} />
            <input aria-label={`${f.label} hex`} className="q-input w-32 font-mono" value={String(value)} onChange={(e) => set(f.name, e.target.value)} maxLength={7} />
          </div>
        ) : (
          <input id={id} className="q-input" inputMode={f.type === "number" ? "numeric" : f.type === "decimal" ? "decimal" : undefined} value={String(value)} disabled={disabled} onChange={(e) => set(f.name, e.target.value)} />
        )}
      </Field>
    );
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => !next && close()}
      title={record ? `Edit ${cfg.singular}` : `Add ${cfg.singular}`}
      description={record ? `${record.code} · version ${record.version}` : cfg.description}
      footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" className="h-11" onClick={close}>Cancel</Button>
          <Button type="submit" form="master-form" className="h-11" disabled={pending || conflict}>{pending ? "Saving…" : "Save"}</Button>
        </div>
      }
    >
      <form id="master-form" onSubmit={submit} noValidate className="space-y-4">
        {conflict && (
          <div role="alert" className="q-banner q-banner-warning flex flex-wrap items-center gap-3">
            <span className="min-w-0 flex-1 text-sm">Changed by someone else. Reload to see their changes.</span>
            <Button type="button" size="sm" variant="outline" onClick={() => { void queryClient.invalidateQueries({ queryKey: ["masters", masterKey] }); setLeaveGuard(null); onClose(); }}><RotateCcw size={13} /> Reload</Button>
          </div>
        )}
        {errors.form && <p role="alert" className="q-error">{errors.form}</p>}
        {record && (
          <p className="flex items-center gap-2 rounded-2xl bg-muted px-4 py-3 text-xs text-muted-foreground">
            {record.is_system && <Lock size={13} aria-hidden="true" />}
            {record.is_system ? "System record: the code cannot change and it cannot be deleted. " : ""}
            Used in {used} record{used === 1 ? "" : "s"}.
            {used > 0 && !record.is_system ? " The code is locked." : ""}
          </p>
        )}
        <Field label="Code *" htmlFor="mf-code" error={errors.code} hint={codeLocked ? undefined : "Letters and digits; saved in capitals."}>
          <input id="mf-code" className="q-input font-mono uppercase" value={String(values.code)} disabled={codeLocked} maxLength={40} onChange={(e) => set("code", e.target.value)} />
        </Field>
        <Field label="Name *" htmlFor="mf-name" error={errors.name}>
          <input id="mf-name" className="q-input" value={String(values.name)} maxLength={120} onChange={(e) => set("name", e.target.value)} />
        </Field>
        <Field label="Description" htmlFor="mf-description">
          <textarea id="mf-description" rows={2} className="q-input h-auto py-2" value={String(values.description)} onChange={(e) => set("description", e.target.value)} />
        </Field>
        {cfg.extraFields.map(renderExtra)}
      </form>
    </Sheet>
  );
}
