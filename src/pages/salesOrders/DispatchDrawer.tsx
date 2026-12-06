import { useEffect, useState } from "react";
import { CheckCircle2, PackageCheck, Printer, Truck, X } from "lucide-react";
import { Sheet } from "../../components/ui/sheet";
import { Modal } from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { DatePicker } from "../../components/ui/calendar";
import { DataState } from "../../components/ui/async-state";
import { toast } from "../../components/ui/toast";
import { Banner, Field } from "../../components/sales/ui";
import { useDispatch, useDispatchAction } from "../../hooks/useDispatches";
import { ApiError, simulateDispatchEdit, type DispatchAction, type MaxChange } from "../../api/dispatches";
import { useSession } from "../../lib/permissions";
import { go, setLeaveGuard } from "../../lib/route";
import { dateTime, dubaiToday, longDate, quantity } from "../../lib/formatters";
import { cn } from "../../lib/utils";
import { dispatchStatusLabels, transporters, type Dispatch } from "../../types/dispatch";
import { base, DispatchStatusBadge } from "./shared";

const steps = ["planned", "loaded", "in_transit", "delivered"] as const;
const fid = (path: string) => `dsd-${path.replace(/\./g, "-")}`;
const nowTime = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Dubai", hour: "2-digit", minute: "2-digit" });

/** Dispatch details and the Planned → Loaded → In transit → Delivered flow. */
export function DispatchDrawer({ dispatchId, onClose }: { dispatchId: string | null; onClose: () => void }) {
  const dispatch = useDispatch(dispatchId);
  const [dirty, setDirty] = useState(false);
  const close = () => {
    if (dirty && !window.confirm("Discard your changes to this dispatch?")) return;
    setDirty(false);
    setLeaveGuard(null);
    onClose();
  };
  const ds = dispatch.data;
  return (
    <Sheet
      open={!!dispatchId}
      onOpenChange={(open) => !open && close()}
      title={ds ? ds.dispatchNo : "Dispatch"}
      description={ds ? `${ds.salesOrderNumber} · ${ds.customerName}` : undefined}
    >
      {dispatch.isPending ? (
        <div className="space-y-3" role="status" aria-label="Loading dispatch">
          {[1, 2, 3].map((key) => <div key={key} className="skeleton h-16 w-full" />)}
        </div>
      ) : dispatch.isError ? (
        <DataState
          error
          title={dispatch.error instanceof ApiError && dispatch.error.status === 404 ? "This dispatch doesn't exist." : undefined}
          onRetry={() => dispatch.refetch()}
        />
      ) : (
        <DispatchBody key={`${dispatch.data.id}:${dispatch.data.version}`} ds={dispatch.data} onDirty={setDirty} onReload={() => dispatch.refetch()} />
      )}
    </Sheet>
  );
}

function DispatchBody({ ds, onDirty, onReload }: { ds: Dispatch; onDirty: (dirty: boolean) => void; onReload: () => void }) {
  const session = useSession();
  const action = useDispatchAction();
  const canAct = session.can("salesOrder.create");
  const [trip, setTrip] = useState({ vehicleNo: ds.vehicleNo, driverName: ds.driverName, driverPhone: ds.driverPhone, transporter: ds.transporter });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pod, setPod] = useState<null | { receiverName: string; date: string; time: string; notes: string; lines: Record<string, { short: number; damaged: number }> }>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [changed, setChanged] = useState<MaxChange[] | null>(null);
  const tripDirty =
    ds.status === "planned" &&
    (trip.vehicleNo !== ds.vehicleNo || trip.driverName !== ds.driverName || trip.driverPhone !== ds.driverPhone || trip.transporter !== ds.transporter);
  const dirty = tripDirty || !!pod;
  useEffect(() => {
    onDirty(dirty);
    setLeaveGuard(dirty ? "You have unsaved changes to this dispatch. Leave without saving?" : null);
  }, [dirty, onDirty]);
  useEffect(() => () => setLeaveGuard(null), []);

  const run = (input: DispatchAction, done: string) => {
    if (action.isPending) return;
    action.mutate(
      { id: ds.id, input: { ...input, version: ds.version, user: session.user } },
      {
        onSuccess: (saved) => {
          setLeaveGuard(null);
          onDirty(false);
          toast({ title: done, description: `${saved.dispatchNo} · ${dispatchStatusLabels[saved.status]}${saved.deliveryNoteNo && input.action === "load" ? ` · ${saved.deliveryNoteNo}` : ""}` });
        },
        onError: (error) => {
          if (error instanceof ApiError && error.code === "version_conflict") setConflict(true);
          else if (error instanceof ApiError && error.code === "availability_changed") setChanged(error.details as MaxChange[]);
          else toast({ title: "That didn't work", description: error.message, tone: "error" });
        },
      },
    );
  };
  const load = () => {
    const next: Record<string, string> = {};
    if (!trip.vehicleNo.trim()) next.vehicleNo = "Add the vehicle before loading.";
    if (!trip.driverName.trim()) next.driverName = "Add the driver before loading.";
    setErrors(next);
    if (Object.keys(next).length) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.sheet-content [aria-invalid="true"]')?.focus());
      return;
    }
    run({ action: "load", ...trip }, "Loaded · delivery note issued");
  };
  const startPod = () =>
    setPod({ receiverName: "", date: dubaiToday(), time: nowTime(), notes: "", lines: Object.fromEntries(ds.lines.map((l) => [l.soLineId, { short: 0, damaged: 0 }])) });
  const savePod = () => {
    if (!pod) return;
    const next: Record<string, string> = {};
    if (!pod.receiverName.trim()) next.receiverName = "Add who received the goods.";
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(pod.time)) next.time = "Use HH:MM, e.g. 14:30.";
    for (const line of ds.lines) {
      const value = pod.lines[line.soLineId];
      if (![value.short, value.damaged].every((v) => Number.isFinite(v) && v >= 0)) next[`pod.${line.soLineId}`] = "Enter 0 or more.";
      else if (value.short + value.damaged > line.qty) next[`pod.${line.soLineId}`] = `Can't be more than the ${quantity(line.qty)} sent.`;
    }
    setErrors(next);
    if (Object.keys(next).length) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.sheet-content [aria-invalid="true"]')?.focus());
      return;
    }
    run(
      {
        action: "deliver",
        pod: {
          receiverName: pod.receiverName,
          receivedAt: new Date(`${pod.date}T${pod.time}:00+04:00`).toISOString(),
          notes: pod.notes,
          lines: ds.lines.map((l) => ({ soLineId: l.soLineId, shortQty: pod.lines[l.soLineId].short, damagedQty: pod.lines[l.soLineId].damaged })),
        },
      },
      "Delivery recorded",
    );
  };

  const stepIndex = steps.indexOf(ds.status as (typeof steps)[number]);
  const busy = action.isPending;

  return (
    <div className="space-y-6">
      {conflict && (
        <Banner tone="warning" title="This dispatch was changed by someone else." action={<Button size="sm" onClick={onReload}>Reload</Button>}>
          Reload to see the latest version before continuing.
        </Banner>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DispatchStatusBadge status={ds.status} />
        <button type="button" className="order-link text-sm" onClick={() => go(`${base}/${ds.salesOrderId}`)}>Open {ds.salesOrderNumber}</button>
      </div>

      {ds.status !== "cancelled" && (
        <ol className="grid grid-cols-4 gap-2" aria-label="Dispatch progress">
          {steps.map((step, index) => {
            const state = index < stepIndex || ds.status === "delivered" ? "done" : index === stepIndex ? "current" : "future";
            return (
              <li key={step} aria-current={state === "current" ? "step" : undefined} className="min-w-0">
                <span className={cn("block h-1.5 rounded-full", state === "future" ? "bg-muted" : "bg-primary", state === "current" && "bg-primary/60")} />
                <span className={cn("mt-1.5 block truncate text-[11px]", state === "future" ? "text-muted-foreground" : "font-medium")}>{dispatchStatusLabels[step]}</span>
              </li>
            );
          })}
        </ol>
      )}

      <dl className="details-list">
        <div><dt>Planned date</dt><dd>{longDate(ds.plannedDate)}{ds.plannedDate < dubaiToday() && !["delivered", "cancelled"].includes(ds.status) && <span className="ml-1 text-accent">· overdue</span>}</dd></div>
        <div><dt>Warehouse</dt><dd>{ds.warehouse}</dd></div>
        <div><dt>Site</dt><dd>{ds.siteAddress || "—"}</dd></div>
        {ds.deliveryNoteNo && <div><dt>Delivery note</dt><dd>{ds.deliveryNoteNo}</dd></div>}
        {ds.loadedAt && <div><dt>Loaded</dt><dd>{dateTime(ds.loadedAt)}</dd></div>}
      </dl>

      <section aria-labelledby="dsd-lines">
        <h3 id="dsd-lines" className="mb-2 text-sm font-semibold">Items</h3>
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {ds.lines.map((line) => (
            <li key={line.soLineId} className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm">
              <span className="min-w-0">
                <span className="block font-medium">{line.description}</span>
                <span className="block text-[11px] text-muted-foreground">
                  {line.bundles ? `${line.bundles} bundles` : "Loose"}{line.batchNo ? ` · Batch ${line.batchNo}` : ""}
                </span>
              </span>
              <span className="shrink-0 font-medium tabular-nums">{quantity(line.qty)} {line.uom}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="dsd-trip" className="space-y-3">
        <h3 id="dsd-trip" className="text-sm font-semibold">Vehicle & driver</h3>
        {ds.status === "planned" && canAct ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Vehicle no." htmlFor={fid("vehicleNo")} error={errors.vehicleNo}>
              <input id={fid("vehicleNo")} className="q-input" aria-invalid={!!errors.vehicleNo || undefined} aria-describedby={errors.vehicleNo ? `${fid("vehicleNo")}-error` : undefined} value={trip.vehicleNo} onChange={(event) => setTrip({ ...trip, vehicleNo: event.target.value })} />
            </Field>
            <div className="q-field">
              <span className="q-field-label" id={fid("transporter")}>Transporter</span>
              <div className="q-tabs w-fit" role="radiogroup" aria-labelledby={fid("transporter")}>
                {transporters.map((t) => (
                  <button key={t} type="button" role="radio" aria-checked={trip.transporter === t} aria-selected={trip.transporter === t} onClick={() => setTrip({ ...trip, transporter: t })}>{t}</button>
                ))}
              </div>
            </div>
            <Field label="Driver" htmlFor={fid("driverName")} error={errors.driverName}>
              <input id={fid("driverName")} className="q-input" aria-invalid={!!errors.driverName || undefined} aria-describedby={errors.driverName ? `${fid("driverName")}-error` : undefined} value={trip.driverName} onChange={(event) => setTrip({ ...trip, driverName: event.target.value })} />
            </Field>
            <Field label="Driver phone" htmlFor={fid("driverPhone")}>
              <input id={fid("driverPhone")} type="tel" className="q-input" value={trip.driverPhone} onChange={(event) => setTrip({ ...trip, driverPhone: event.target.value })} />
            </Field>
          </div>
        ) : (
          <dl className="details-list">
            <div><dt>Vehicle</dt><dd>{ds.vehicleNo || "—"} · {ds.transporter}</dd></div>
            <div><dt>Driver</dt><dd>{ds.driverName || "—"}{ds.driverPhone && ` · ${ds.driverPhone}`}</dd></div>
          </dl>
        )}
      </section>

      {ds.pod && (
        <section aria-labelledby="dsd-pod" className="rounded-2xl bg-muted/60 p-4 text-sm">
          <h3 id="dsd-pod" className="flex items-center gap-2 font-semibold"><PackageCheck size={15} /> Proof of delivery</h3>
          <p className="mt-2">Received by {ds.pod.receiverName} · {dateTime(ds.pod.receivedAt)}</p>
          {(ds.pod.shortQty > 0 || ds.pod.damagedQty > 0) && (
            <p className="mt-1 text-accent">Short {quantity(ds.pod.shortQty)} · Damaged {quantity(ds.pod.damagedQty)}. Returned to the order balance.</p>
          )}
          {ds.pod.notes && <p className="mt-1 whitespace-pre-line text-xs text-muted-foreground">{ds.pod.notes}</p>}
        </section>
      )}

      {pod && (
        <section aria-labelledby="dsd-podform" className="space-y-4 rounded-2xl border border-border p-4">
          <h3 id="dsd-podform" className="text-sm font-semibold">Record delivery</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Received by" htmlFor={fid("receiverName")} error={errors.receiverName} className="sm:col-span-2">
              <input id={fid("receiverName")} className="q-input" aria-invalid={!!errors.receiverName || undefined} aria-describedby={errors.receiverName ? `${fid("receiverName")}-error` : undefined} value={pod.receiverName} onChange={(event) => setPod({ ...pod, receiverName: event.target.value })} />
            </Field>
            <Field label="Date" htmlFor={fid("podDate")}>
              <DatePicker id={fid("podDate")} value={pod.date} onChange={(date) => setPod({ ...pod, date })} />
            </Field>
            <Field label="Time (HH:MM)" htmlFor={fid("time")} error={errors.time}>
              <input id={fid("time")} inputMode="numeric" className="q-input" aria-invalid={!!errors.time || undefined} aria-describedby={errors.time ? `${fid("time")}-error` : undefined} value={pod.time} onChange={(event) => setPod({ ...pod, time: event.target.value })} />
            </Field>
          </div>
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Short or damaged quantities go back on the order balance so they can be re-sent.</p>
            {ds.lines.map((line) => {
              const value = pod.lines[line.soLineId];
              const err = errors[`pod.${line.soLineId}`];
              const setValue = (patch: Partial<typeof value>) => setPod({ ...pod, lines: { ...pod.lines, [line.soLineId]: { ...value, ...patch } } });
              const parse = (raw: string) => (raw === "" ? Number.NaN : Number(raw));
              return (
                <div key={line.soLineId} className="grid grid-cols-2 gap-3">
                  <p className="col-span-2 truncate text-xs font-medium">{line.description} · {quantity(line.qty)} {line.uom} sent</p>
                  <div className="q-field">
                    <label htmlFor={fid(`short.${line.soLineId}`)}>Short</label>
                    <input id={fid(`short.${line.soLineId}`)} type="number" inputMode="decimal" min="0" step="0.001" className="q-input q-num" aria-invalid={!!err || undefined} value={Number.isFinite(value.short) ? value.short : ""} onChange={(event) => setValue({ short: parse(event.target.value) })} />
                  </div>
                  <div className="q-field">
                    <label htmlFor={fid(`damaged.${line.soLineId}`)}>Damaged</label>
                    <input id={fid(`damaged.${line.soLineId}`)} type="number" inputMode="decimal" min="0" step="0.001" className="q-input q-num" aria-invalid={!!err || undefined} value={Number.isFinite(value.damaged) ? value.damaged : ""} onChange={(event) => setValue({ damaged: parse(event.target.value) })} />
                  </div>
                  {err && <p className="q-error col-span-2" role="alert">{err}</p>}
                </div>
              );
            })}
          </div>
          <Field label="Notes" htmlFor={fid("podNotes")}>
            <textarea id={fid("podNotes")} className="q-input" rows={2} value={pod.notes} onChange={(event) => setPod({ ...pod, notes: event.target.value })} />
          </Field>
        </section>
      )}

      {confirmCancel && (
        <Banner
          tone="warning"
          title={`Cancel ${ds.dispatchNo}?`}
          action={
            <div className="flex shrink-0 gap-2">
              <Button size="sm" disabled={busy} onClick={() => run({ action: "cancel" }, "Dispatch cancelled")}>Yes, cancel</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmCancel(false)}>Keep</Button>
            </div>
          }
        >
          Its quantities go back on the order balance.
        </Banner>
      )}

      {canAct && (
        <div className="sticky bottom-0 -mx-5 flex flex-wrap justify-end gap-2 border-t border-border bg-card px-5 py-4 sm:-mx-6 sm:px-6">
          {import.meta.env.DEV && !["delivered", "cancelled"].includes(ds.status) && (
            <Button variant="ghost" className="mr-auto h-11" onClick={async () => { await simulateDispatchEdit(ds.id); toast({ title: "Simulated an edit by another user", description: "Your next action will hit a version conflict." }); }}>
              Simulate edit
            </Button>
          )}
          {ds.deliveryNoteNo && (
            <Button variant="outline" className="h-11" onClick={() => go(`${base}/dispatches/${ds.id}/print`)}>
              <Printer size={15} /> Delivery note
            </Button>
          )}
          {ds.status === "planned" && (
            <>
              <Button variant="ghost" className="h-11" disabled={busy} onClick={() => setConfirmCancel(true)}><X size={15} /> Cancel dispatch</Button>
              <Button className="h-11" disabled={busy} onClick={load}><PackageCheck size={15} /> {busy ? "Saving…" : "Mark loaded"}</Button>
            </>
          )}
          {ds.status === "loaded" && (
            <Button className="h-11" disabled={busy} onClick={() => run({ action: "in_transit" }, "On the road")}><Truck size={15} /> {busy ? "Saving…" : "Mark in transit"}</Button>
          )}
          {(ds.status === "in_transit" || ds.status === "loaded") &&
            (pod ? (
              <>
                <Button variant="ghost" className="h-11" onClick={() => setPod(null)}>Discard</Button>
                <Button className="h-11" disabled={busy} onClick={savePod}><CheckCircle2 size={15} /> {busy ? "Saving…" : "Save delivery"}</Button>
              </>
            ) : (
              <Button variant={ds.status === "loaded" ? "outline" : "default"} className="h-11" onClick={startPod}><CheckCircle2 size={15} /> Record delivery</Button>
            ))}
        </div>
      )}

      <Modal open={!!changed} onOpenChange={(value) => !value && setChanged(null)} title="Availability changed" description="There isn't enough balance or stock left to load everything on this dispatch.">
        <ul className="divide-y divide-border rounded-xl border border-border text-sm">
          {changed?.map((c) => (
            <li key={c.soLineId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-medium">{c.description}</span>
              <span className="tabular-nums text-muted-foreground">Planned {quantity(c.qty)} · can load <b className="text-accent">{quantity(c.now)}</b> {c.uom}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">Cancel this dispatch and create a new one with the quantities that are available.</p>
        {/* TODO: allow editing quantities of a planned dispatch instead of cancel-and-recreate. */}
        <Button className="mt-6 h-11 w-full" onClick={() => setChanged(null)}>OK</Button>
      </Modal>
    </div>
  );
}
