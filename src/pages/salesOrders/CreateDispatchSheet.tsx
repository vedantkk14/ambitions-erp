import { useEffect, useMemo, useState } from "react";
import { Truck } from "lucide-react";
import { Sheet } from "../../components/ui/sheet";
import { Modal } from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { DatePicker } from "../../components/ui/calendar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { DataState } from "../../components/ui/async-state";
import { toast } from "../../components/ui/toast";
import { Banner, Field } from "../../components/sales/ui";
import { useCreateDispatch, useDispatchPlan } from "../../hooks/useDispatches";
import { ApiError, type MaxChange } from "../../api/dispatches";
import { useSession } from "../../lib/permissions";
import { setLeaveGuard } from "../../lib/route";
import { dubaiToday, quantity } from "../../lib/formatters";
import { cn } from "../../lib/utils";
import { transporters, warehouses, type DispatchForm, type DispatchPlan } from "../../types/dispatch";

const fid = (path: string) => `cds-${path.replace(/\./g, "-")}`;
const decimals3 = (v: number) => Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6;

/** Right-side sheet (bottom sheet on phones) to plan a dispatch for one order. */
export function CreateDispatchSheet({ orderId, onClose }: { orderId: string | null; onClose: () => void }) {
  const plan = useDispatchPlan(orderId);
  const [dirty, setDirty] = useState(false);
  const close = () => {
    if (dirty && !window.confirm("Discard this dispatch? Your entries will be lost.")) return;
    setDirty(false);
    setLeaveGuard(null);
    onClose();
  };
  return (
    <Sheet
      open={!!orderId}
      onOpenChange={(open) => !open && close()}
      title={plan.data ? `Create dispatch · ${plan.data.orderNumber}` : "Create dispatch"}
      description={plan.data ? `${plan.data.customerName}${plan.data.siteAddress ? ` · ${plan.data.siteAddress}` : ""}` : undefined}
    >
      {plan.isPending ? (
        <div className="space-y-3" role="status" aria-label="Loading order balance">
          {[1, 2, 3, 4].map((key) => <div key={key} className="skeleton h-16 w-full" />)}
        </div>
      ) : plan.isError ? (
        <DataState error onRetry={() => plan.refetch()} />
      ) : plan.data.blockedReason ? (
        <Banner tone="warning" title="This order can't be dispatched.">{plan.data.blockedReason}</Banner>
      ) : !plan.data.lines.some((line) => line.balance > 0) ? (
        <DataState title="Nothing left to dispatch. Everything is dispatched or already on planned dispatches." />
      ) : (
        <DispatchEditor key={plan.data.orderId} plan={plan.data} onDirty={setDirty} onDone={() => { setDirty(false); onClose(); }} onRefresh={() => plan.refetch()} />
      )}
    </Sheet>
  );
}

function DispatchEditor({
  plan,
  onDirty,
  onDone,
  onRefresh,
}: {
  plan: DispatchPlan;
  onDirty: (dirty: boolean) => void;
  onDone: () => void;
  onRefresh: () => void;
}) {
  const session = useSession();
  const create = useCreateDispatch();
  const open = plan.lines.filter((line) => line.balance > 0);
  const [initial] = useState<DispatchForm>(() => ({
    plannedDate: dubaiToday(),
    warehouse: warehouses[0],
    vehicleNo: "",
    driverName: "",
    driverPhone: "",
    transporter: "Own fleet",
    lines: open.map((line) => ({ soLineId: line.soLineId, qty: line.max, bundles: 0, batchNo: "" })),
  }));
  const [form, setForm] = useState(initial);
  const [snapshot, setSnapshot] = useState(() => Object.fromEntries(plan.lines.map((l) => [l.soLineId, l.max])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [changed, setChanged] = useState<MaxChange[] | null>(null);
  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(initial), [form, initial]);
  useEffect(() => {
    onDirty(dirty);
    setLeaveGuard(dirty ? "You have an unsaved dispatch. Leave without saving?" : null);
  }, [dirty, onDirty]);
  useEffect(() => () => setLeaveGuard(null), []);

  const set = <K extends keyof DispatchForm>(key: K, value: DispatchForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: "" }));
  };
  const setLine = (index: number, patch: Partial<DispatchForm["lines"][number]>) => {
    setForm((current) => ({ ...current, lines: current.lines.map((line, i) => (i === index ? { ...line, ...patch } : line)) }));
    setErrors((current) => ({ ...current, [`lines.${index}`]: "", lines: "" }));
  };
  const planLine = (soLineId: string) => plan.lines.find((l) => l.soLineId === soLineId)!;

  function validate() {
    const next: Record<string, string> = {};
    if (!form.plannedDate) next.plannedDate = "Choose a date.";
    form.lines.forEach((line, index) => {
      const max = planLine(line.soLineId).max;
      if (!Number.isFinite(line.qty) || line.qty < 0) next[`lines.${index}`] = "Enter a quantity, or 0 to skip.";
      else if (!decimals3(line.qty)) next[`lines.${index}`] = "Use up to 3 decimals.";
      else if (line.qty > max) next[`lines.${index}`] = `Max ${quantity(max)}.`;
      else if (!Number.isInteger(line.bundles) || line.bundles < 0) next[`lines.${index}`] = "Bundles must be a whole number.";
    });
    if (!form.lines.some((line) => line.qty > 0)) next.lines = "Enter a quantity on at least one line.";
    setErrors(next);
    const ok = !Object.values(next).some(Boolean);
    if (!ok) requestAnimationFrame(() => document.querySelector<HTMLElement>('.sheet-content [aria-invalid="true"]')?.focus());
    return ok;
  }

  function submit() {
    if (create.isPending || !validate()) return;
    create.mutate(
      { orderId: plan.orderId, form: { ...form, lines: form.lines.filter((l) => l.qty > 0) }, maxSnapshot: snapshot, user: session.user },
      {
        onSuccess: (ds) => {
          setLeaveGuard(null);
          toast({ title: `Dispatch ${ds.dispatchNo} planned`, description: "Load it from the Dispatch schedule when the truck is ready." });
          onDone();
        },
        onError: (error) => {
          if (error instanceof ApiError && error.code === "availability_changed") setChanged(error.details as MaxChange[]);
          else toast({ title: "Couldn't create the dispatch", description: error.message, tone: "error" });
        },
      },
    );
  }
  function acceptChanges() {
    if (!changed) return;
    setForm((current) => ({
      ...current,
      lines: current.lines.map((line) => {
        const change = changed.find((c) => c.soLineId === line.soLineId);
        return change ? { ...line, qty: Math.min(line.qty, change.now) } : line;
      }),
    }));
    setSnapshot((current) => ({ ...current, ...Object.fromEntries(changed.map((c) => [c.soLineId, c.now])) }));
    setChanged(null);
    onRefresh();
  }

  const past = !!form.plannedDate && form.plannedDate < dubaiToday();
  const totalLines = form.lines.filter((l) => l.qty > 0).length;

  return (
    <div className="space-y-6 pb-2">
      <section aria-labelledby="cds-lines-title">
        <h3 id="cds-lines-title" className="mb-1 text-sm font-semibold">What's going</h3>
        <p className="mb-3 text-xs text-muted-foreground">Pre-filled with what can go now. Set a line to 0 to leave it for a later dispatch.</p>
        {errors.lines && <p className="q-error mb-2" role="alert">{errors.lines}</p>}
        <ul className="space-y-3">
          {form.lines.map((line, index) => {
            const p = planLine(line.soLineId);
            const err = errors[`lines.${index}`];
            return (
              <li key={line.soLineId} className={cn("rounded-2xl border p-3", err ? "border-accent" : "border-border")}>
                <p className="text-sm font-medium">{p.description}</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Ordered {quantity(p.ordered)} · Dispatched {quantity(p.dispatched)}
                  {p.planned > 0 && ` · On planned dispatches ${quantity(p.planned)}`} · Balance {quantity(p.balance)} {p.uom}
                  {p.stock !== null && ` · QC-approved FG ${quantity(p.stock)}`}
                </p>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-[1.2fr_0.8fr_1fr]">
                  <div className="q-field col-span-2 sm:col-span-1">
                    <label htmlFor={fid(`lines.${index}.qty`)}>Qty ({p.uom})</label>
                    <input
                      id={fid(`lines.${index}.qty`)}
                      type="number"
                      inputMode="decimal"
                      step="0.001"
                      min="0"
                      max={p.max}
                      className="q-input q-num"
                      aria-invalid={!!err || undefined}
                      aria-describedby={`${fid(`lines.${index}.qty`)}-hint`}
                      value={Number.isFinite(line.qty) ? line.qty : ""}
                      onChange={(event) => setLine(index, { qty: event.target.value === "" ? Number.NaN : Number(event.target.value) })}
                    />
                    <p id={`${fid(`lines.${index}.qty`)}-hint`} className={err ? "q-error" : "q-hint"}>
                      {err || `Max: ${quantity(p.max)} ${p.uom}`}
                    </p>
                  </div>
                  <div className="q-field">
                    <label htmlFor={fid(`lines.${index}.bundles`)}>Bundles</label>
                    <input id={fid(`lines.${index}.bundles`)} type="number" inputMode="numeric" step="1" min="0" className="q-input q-num" value={Number.isFinite(line.bundles) ? line.bundles : ""} onChange={(event) => setLine(index, { bundles: event.target.value === "" ? Number.NaN : Number(event.target.value) })} />
                  </div>
                  <div className="q-field">
                    <label htmlFor={fid(`lines.${index}.batch`)}>Batch no.</label>
                    <input id={fid(`lines.${index}.batch`)} className="q-input" value={line.batchNo} onChange={(event) => setLine(index, { batchNo: event.target.value })} placeholder="Optional" />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="cds-trip-title" className="space-y-4">
        <h3 id="cds-trip-title" className="text-sm font-semibold">Trip</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Planned date" htmlFor={fid("plannedDate")} error={errors.plannedDate} hint={past ? "This date is in the past." : undefined}>
            <DatePicker id={fid("plannedDate")} value={form.plannedDate} onChange={(value) => set("plannedDate", value)} invalid={!!errors.plannedDate} />
          </Field>
          <Field label="Warehouse" htmlFor={fid("warehouse")}>
            <Select value={form.warehouse} onValueChange={(value) => set("warehouse", value as DispatchForm["warehouse"])}>
              <SelectTrigger id={fid("warehouse")}><SelectValue /></SelectTrigger>
              <SelectContent>
                {warehouses.map((w) => <SelectItem key={w} value={w}>{w}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Vehicle no." htmlFor={fid("vehicleNo")} hint="Needed before loading.">
            <input id={fid("vehicleNo")} className="q-input" value={form.vehicleNo} onChange={(event) => set("vehicleNo", event.target.value)} placeholder="e.g. DXB L 41872" />
          </Field>
          <div className="q-field">
            <span className="q-field-label" id={fid("transporter")}>Transporter</span>
            <div className="q-tabs w-fit" role="radiogroup" aria-labelledby={fid("transporter")}>
              {transporters.map((t) => (
                <button key={t} type="button" role="radio" aria-checked={form.transporter === t} aria-selected={form.transporter === t} onClick={() => set("transporter", t)}>{t}</button>
              ))}
            </div>
          </div>
          <Field label="Driver" htmlFor={fid("driverName")} hint="Needed before loading.">
            <input id={fid("driverName")} className="q-input" value={form.driverName} onChange={(event) => set("driverName", event.target.value)} autoComplete="off" />
          </Field>
          <Field label="Driver phone" htmlFor={fid("driverPhone")}>
            <input id={fid("driverPhone")} type="tel" inputMode="tel" className="q-input" value={form.driverPhone} onChange={(event) => set("driverPhone", event.target.value)} placeholder="+971 5x xxx xxxx" />
          </Field>
        </div>
      </section>

      <div className="sticky bottom-0 -mx-5 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-card px-5 py-4 sm:-mx-6 sm:px-6">
        <p className="text-xs text-muted-foreground">{totalLines} line{totalLines === 1 ? "" : "s"} on this dispatch</p>
        <Button className="h-11" disabled={create.isPending} onClick={submit}>
          <Truck size={15} /> {create.isPending ? "Saving…" : "Create dispatch"}
        </Button>
      </div>

      <Modal open={!!changed} onOpenChange={(value) => !value && setChanged(null)} title="Availability changed" description="Another dispatch or a stock movement changed what can go. Check these lines.">
        <ul className="divide-y divide-border rounded-xl border border-border text-sm">
          {changed?.map((c) => (
            <li key={c.soLineId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-medium">{c.description}</span>
              <span className="tabular-nums text-muted-foreground">
                Max {quantity(c.before)} → <b className="text-accent">{quantity(c.now)}</b> {c.uom} · you entered {quantity(c.qty)}
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
          <Button variant="outline" className="h-11" onClick={() => setChanged(null)}>Keep editing</Button>
          <Button className="h-11" onClick={acceptChanges}>Use new maximums</Button>
        </div>
      </Modal>
    </div>
  );
}
