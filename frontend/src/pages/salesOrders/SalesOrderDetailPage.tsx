import { useMemo, useState } from "react";
import { ClassificationRows } from "../../components/masters/SalesClassification";
import * as Tabs from "@radix-ui/react-tabs";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  Ellipsis,
  FilePen,
  FileText,
  PackageCheck,
  Paperclip,
  Printer,
  Scissors,
  ShieldCheck,
  Truck,
  Wallet,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { Modal } from "../../components/ui/dialog";
import { Tip } from "../../components/ui/tooltip";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { toast } from "../../components/ui/toast";
import {
  ActivityList,
  Banner,
  CostMarginPanel,
  LinesReadOnly,
  NoteDialog,
  ProgressBar,
  TotalsList,
  Truncate,
} from "../../components/sales/ui";
import { useSalesOrder, useSalesOrderAction, useSalesOrderLookups } from "../../hooks/useSalesOrders";
import { useDispatchList } from "../../hooks/useDispatches";
import { ApiError } from "../../api/salesOrders";
import { useSession } from "../../lib/permissions";
import { go, replaceQuery } from "../../lib/route";
import { dateTime, dubaiToday, longDate, money, quantity } from "../../lib/formatters";
import { documentTotals } from "../../lib/salesMath";
import { APPROVAL_RULES } from "../../lib/quotationMath";
import { advanceRequired, dispatchBlockReason, isDelayed, lineBalance, salesOrderActions } from "../../lib/salesOrderRules";
import { cn } from "../../lib/utils";
import {
  fulfilmentLabels,
  terminalOrderStatuses,
  type SalesOrder,
  type SalesOrderAction,
  type SalesOrderLookups,
  type SalesOrderStatus,
  type ServerSalesOrderAction,
} from "../../types/salesOrder";
import { DispatchCard } from "./DispatchSchedule";
import { base, DeliveryDate, SalesOrderStatusBadge } from "./shared";

type DialogKind = "release_hold" | "cancel" | "close_short" | "record_advance" | null;

export function SalesOrderDetailPage({ id }: { id: string }) {
  const order = useSalesOrder(id);
  const lookups = useSalesOrderLookups();
  if (order.isPending || lookups.isPending)
    return (
      <div className="space-y-5">
        <CardSkeleton className="!min-h-[160px]" />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <CardSkeleton className="!min-h-[420px]" />
          <CardSkeleton className="!min-h-[420px]" />
        </div>
      </div>
    );
  if (order.isError || lookups.isError)
    return (
      <div className="dashboard-card">
        <DataState
          error
          title={order.error instanceof ApiError && order.error.status === 404 ? "This order doesn't exist." : undefined}
          onRetry={() => (order.isError ? order.refetch() : lookups.refetch())}
        />
      </div>
    );
  return <OrderView order={order.data} lookups={lookups.data} />;
}

interface ActionButton {
  key: SalesOrderAction;
  label: string;
  icon: typeof CheckCircle2;
  onClick: () => void;
}

function OrderView({ order, lookups }: { order: SalesOrder; lookups: SalesOrderLookups }) {
  const session = useSession();
  const action = useSalesOrderAction();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const actions = salesOrderActions(order, session.user);
  const totals = useMemo(() => documentTotals(order.lines), [order.lines]);
  const customer = lookups.customers.find((c) => c.id === order.customerId);
  const contact = customer?.contacts.find((c) => c.id === order.contactId);
  const required = advanceRequired(order, totals.total);
  const delayed = isDelayed(order, dubaiToday());
  const canReleaseRole = session.can("salesOrder.release_credit_hold");
  const blocked = dispatchBlockReason(order.status);
  const openDispatch = () => replaceQuery({ newDispatch: order.id });
  // Once planned dispatches already cover every unshipped quantity there is nothing left to plan,
  // so "Create dispatch" goes away until a dispatch is cancelled or the order changes.
  const orderDispatches = useDispatchList({ status: "all", warehouse: "", from: "", to: "", orderId: order.id });
  const fullyPlanned =
    !!orderDispatches.data &&
    order.lines.length > 0 &&
    order.lines.every((line) => {
      const planned = orderDispatches.data!
        .filter((d) => d.status === "planned")
        .flatMap((d) => d.lines)
        .filter((l) => l.soLineId === line.id)
        .reduce((sum, l) => sum + l.qty, 0);
      return line.qty - line.dispatched - planned < 0.0005;
    });

  const run = (kind: ServerSalesOrderAction, note?: string) =>
    action.mutate(
      { id: order.id, action: kind, user: session.user, note },
      {
        onSuccess: (saved) => {
          setDialog(null);
          const titles: Record<ServerSalesOrderAction, string> = {
            confirm: "Order confirmed",
            record_advance: "Advance recorded",
            release_hold: "Credit hold released",
            cancel: "Order cancelled",
            close_short: "Order closed short",
          };
          toast({ title: titles[kind], description: `${saved.number} is now ${saved.status.replace(/_/g, " ")}.` });
        },
        onError: (error) =>
          toast({
            title: "That didn't work",
            description: error.message,
            tone: "error",
            action: error instanceof ApiError && error.code === "lpo_required" && actions.has("edit") ? { label: "Add LPO", href: `#${base}/${order.id}/edit` } : undefined,
          }),
      },
    );
  const busy = action.isPending;

  const all: ActionButton[] = [];
  const add = (key: SalesOrderAction, label: string, icon: typeof CheckCircle2, onClick: () => void) => {
    if (key === "create_dispatch" && fullyPlanned) return;
    if (actions.has(key)) all.push({ key, label, icon, onClick });
  };
  add("confirm", "Confirm order", CheckCircle2, () => run("confirm"));
  add("release_hold", "Release hold", ShieldCheck, () => setDialog("release_hold"));
  add("record_advance", "Record advance", Wallet, () => setDialog("record_advance"));
  add("create_dispatch", "Create dispatch", Truck, openDispatch);
  add("edit", "Edit", FilePen, () => go(`${base}/${order.id}/edit`));
  add("amend", "Amend", FilePen, () => go(`${base}/${order.id}/amend`));
  add("close_short", "Close short", Scissors, () => setDialog("close_short"));
  add("cancel", "Cancel order", Ban, () => setDialog("cancel"));
  // The status decides the one primary action; everything else goes in the ⋯ menu.
  const primaryKey: Partial<Record<SalesOrderStatus, SalesOrderAction[]>> = {
    draft: ["confirm", "edit"],
    on_hold_credit: ["release_hold"],
    awaiting_advance: ["record_advance"],
    confirmed: ["create_dispatch"],
    in_production: ["create_dispatch"],
    ready_to_dispatch: ["create_dispatch"],
    partially_dispatched: ["create_dispatch"],
  };
  const primary = all.find((a) => primaryKey[order.status]?.includes(a.key));
  const menu = all.filter((a) => a !== primary);
  const showBlockedDispatch = !fullyPlanned && session.can("salesOrder.create") && !!blocked && !terminalOrderStatuses.includes(order.status) && order.status !== "dispatched";

  const dispatchedPctTotal = order.lines.length ? (order.lines.reduce((s, l) => s + Math.min(l.dispatched, l.qty), 0) / order.lines.reduce((s, l) => s + l.qty, 0)) * 100 : 0;

  return (
    <div className="space-y-5">
      <section className="dashboard-card" aria-labelledby="so-title">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" aria-label="Back to customer orders" onClick={() => go(base)}>
              <ArrowLeft size={18} />
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="so-title" className="text-xl font-semibold tracking-tight">{order.number}</h2>
                <SalesOrderStatusBadge status={order.status} />
              </div>
              <Truncate text={order.customerName} className="mt-1 max-w-[min(520px,70vw)] text-sm font-medium" />
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>LPO {order.lpoNumber || <span className="text-accent">not received</span>}</span>
                <span className="inline-flex items-center gap-1">Delivery <DeliveryDate date={order.deliveryDate} delayed={delayed} /></span>
              </p>
            </div>
          </div>
          <div className="min-w-0 text-left sm:text-right">
            <p className="text-xs text-muted-foreground">Grand total</p>
            <p className="q-amount text-2xl font-semibold tracking-tight">{money(totals.total, order.currency)}</p>
            <div className="mt-1 flex items-center gap-2 sm:justify-end">
              <span className="w-24"><ProgressBar value={dispatchedPctTotal} label="Dispatched" /></span>
              <span className="text-[11px] tabular-nums text-muted-foreground">{Math.round(dispatchedPctTotal)}% dispatched</span>
            </div>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {primary && (
            <Button className="h-11" disabled={busy} onClick={primary.onClick}>
              <primary.icon size={15} /> {primary.label}
            </Button>
          )}
          <Button variant="outline" className="h-11" onClick={() => go(`${base}/${order.id}/print`)}>
            <Printer size={15} /> Print / PDF
          </Button>
          {(menu.length > 0 || showBlockedDispatch) && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant="ghost" size="icon" className="h-11 w-11" aria-label="More actions" disabled={busy}>
                  <Ellipsis size={17} />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="start" className="dropdown-content max-w-[280px]">
                  {menu.map((item) => (
                    <DropdownMenu.Item key={item.key} className={cn("dropdown-item", item.key === "cancel" && "text-accent")} onSelect={item.onClick}>
                      <item.icon size={14} /> {item.label}
                    </DropdownMenu.Item>
                  ))}
                  {showBlockedDispatch && (
                    <DropdownMenu.Item className="dropdown-item flex-col !items-start" disabled>
                      <span className="flex items-center gap-2"><Truck size={14} /> Create dispatch</span>
                      <span className="text-[11px] font-normal text-muted-foreground">{blocked}</span>
                    </DropdownMenu.Item>
                  )}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
        </div>
      </section>

      {order.status === "on_hold_credit" && (
        <Banner tone="warning" title="On hold – credit">
          {order.holdNote || "Credit check failed."}{" "}
          {actions.has("release_hold")
            ? "Release it with a note once Finance is satisfied."
            : canReleaseRole && order.createdBy === session.user.id
              ? "You created this order, so you can't release its hold. Another finance user has to."
              : "Ask a Finance Manager to release the hold."}
        </Banner>
      )}
      {order.status === "awaiting_advance" && (
        <Banner tone="warning" title="Awaiting advance payment">
          {money(required - order.advanceReceived, order.currency)} of the {money(required, order.currency)} advance is still due. Production and dispatch start once it's received.
        </Banner>
      )}
      {(order.status === "cancelled" || order.status === "closed_short") && order.closeReason && (
        <Banner title={order.status === "cancelled" ? "Cancelled" : "Closed short"}>{order.closeReason}</Banner>
      )}
      {delayed && <Banner tone="warning" title="Delivery date has passed.">The order isn't fully dispatched. Agree a new date with the customer and amend the order.</Banner>}
      {customer && customer.status !== "active" && order.status === "draft" && (
        <Banner tone="warning" title={`${customer.name} is ${customer.status === "blocked" ? "blocked" : "on hold"}.`}>Confirming orders for this customer is blocked.</Banner>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <aside className="min-w-0 space-y-5 lg:order-2" aria-label="Order summary">
          <section className="dashboard-card" aria-labelledby="so-cust-title">
            <h3 id="so-cust-title" className="mb-3 text-sm font-semibold">Customer</h3>
            <p className="font-medium">{order.customerName}</p>
            <dl className="mt-3 space-y-2 text-xs">
              <div><dt className="text-muted-foreground">Contact</dt><dd className="mt-0.5">{contact ? `${contact.name} · ${contact.phone}` : "—"}</dd></div>
              <div><dt className="text-muted-foreground">TRN</dt><dd className="mt-0.5">{customer?.trn ?? <span className="text-accent">Not on file</span>}</dd></div>
              <div><dt className="text-muted-foreground">Delivery site</dt><dd className="mt-0.5">{order.siteAddress || "—"}</dd></div>
            </dl>
          </section>
          <FinancialSummary order={order} total={totals.total} required={required} />
          <section className="dashboard-card" aria-labelledby="so-dates-title">
            <h3 id="so-dates-title" className="mb-3 text-sm font-semibold">Key dates</h3>
            <dl className="totals-list">
              <div><dt>Ordered</dt><dd>{longDate(order.orderDate)}</dd></div>
              {order.lpoDate && <div><dt>LPO date</dt><dd>{longDate(order.lpoDate)}</dd></div>}
              {order.confirmedAt && <div><dt>Confirmed</dt><dd>{longDate(order.confirmedAt.slice(0, 10))}</dd></div>}
              <div><dt>Delivery</dt><dd><DeliveryDate date={order.deliveryDate} delayed={delayed} /></dd></div>
              {order.deliveries.length > 0 && <div><dt>Last dispatch</dt><dd>{longDate(order.deliveries[order.deliveries.length - 1].date)}</dd></div>}
            </dl>
          </section>
        </aside>

        <div className="min-w-0 lg:order-1">
          <Tabs.Root defaultValue="overview">
            <Tabs.List className="q-tabs q-tabs-fade max-w-full" aria-label="Order sections">
              <Tabs.Trigger value="overview">Overview</Tabs.Trigger>
              <Tabs.Trigger value="items">Items & fulfilment</Tabs.Trigger>
              <Tabs.Trigger value="dispatches">Dispatches</Tabs.Trigger>
              <Tabs.Trigger value="invoices">Invoices & payments</Tabs.Trigger>
              <Tabs.Trigger value="documents">Documents</Tabs.Trigger>
              <Tabs.Trigger value="activity">Activity</Tabs.Trigger>
            </Tabs.List>

            <Tabs.Content value="overview" className="mt-5 space-y-5 outline-none">
              <section className="dashboard-card" aria-labelledby="so-info-title">
                <h2 id="so-info-title" className="mb-2 text-sm font-semibold">Order details</h2>
                <dl className="details-list">
                  <div><dt>Project</dt><dd>{order.projectName || "—"}</dd></div>
                  <ClassificationRows value={order} />
                  <div><dt>LPO</dt><dd>{order.lpoNumber ? `${order.lpoNumber}${order.lpoDate ? ` · ${longDate(order.lpoDate)}` : ""}` : <span className="text-muted-foreground">Not received</span>}</dd></div>
                  <div>
                    <dt>Quotation</dt>
                    <dd>
                      {order.quotationId ? (
                        <button type="button" className="order-link" onClick={() => go(`crm/quotations/${order.quotationId}`)}>
                          {order.quotationNumber} Rev {order.quotationRevision}
                        </button>
                      ) : "Direct order"}
                    </dd>
                  </div>
                  <div><dt>Salesperson</dt><dd>{order.salespersonName}</dd></div>
                  <div><dt>Currency</dt><dd>{order.currency}{order.currency !== "AED" && ` · 1 ${order.currency} = AED ${order.exchangeRate}`}</dd></div>
                  <div><dt>Payment terms</dt><dd>{order.paymentTerms || "—"}</dd></div>
                  <div><dt>Created by</dt><dd>{order.createdByName} · {dateTime(order.createdAt)}</dd></div>
                </dl>
                {order.notes && <p className="mt-4 whitespace-pre-line rounded-xl bg-muted/60 px-3 py-2 text-xs">{order.notes}</p>}
              </section>
              <TrackingCard order={order} required={required} total={totals.total} />
              <section className="dashboard-card !p-0 overflow-hidden" aria-labelledby="so-lines-title">
                <h2 id="so-lines-title" className="px-6 pt-5 text-sm font-semibold">Lines</h2>
                <div className="mt-3"><LinesReadOnly lines={order.lines} currency={order.currency} useSections={order.useSections} /></div>
                <div className="border-t border-border px-6 py-5 sm:ml-auto sm:max-w-sm"><TotalsList totals={totals} currency={order.currency} /></div>
              </section>
              {session.can("salesOrder.view_cost") && (
                <CostMarginPanel lines={order.lines} totals={totals} currency={order.currency} minMarginPct={APPROVAL_RULES.minMarginPct} />
              )}
            </Tabs.Content>

            <Tabs.Content value="items" className="mt-5 space-y-5 outline-none">
              <FulfilmentTab order={order} />
            </Tabs.Content>
            <Tabs.Content value="dispatches" className="mt-5 outline-none">
              <DispatchesTab order={order} canCreate={actions.has("create_dispatch") && !fullyPlanned} blocked={session.can("salesOrder.create") ? (fullyPlanned ? ALL_PLANNED : blocked) : "Your role can't create dispatches."} onCreate={openDispatch} />
            </Tabs.Content>
            <Tabs.Content value="invoices" className="mt-5 space-y-5 outline-none">
              <InvoicesTab order={order} />
            </Tabs.Content>
            <Tabs.Content value="documents" className="mt-5 outline-none">
              <section className="dashboard-card" aria-label="Documents">
                <ul className="divide-y divide-border">
                  <DocRow icon={FileText} name={`${order.number} · Sales order`} detail="Printable order confirmation" onOpen={() => go(`${base}/${order.id}/print`)} />
                  {order.deliveries.map((d) => (
                    <DocRow key={d.id} icon={Truck} name={`${d.number} · Delivery note`} detail={`${longDate(d.date)} · ${d.status}`} onOpen={() => go(`${base}/dispatches/${d.id}/print`)} />
                  ))}
                  {order.quotationId && (
                    <DocRow icon={FileText} name={`${order.quotationNumber} Rev ${order.quotationRevision}`} detail="Source quotation" onOpen={() => go(`crm/quotations/${order.quotationId}`)} />
                  )}
                  {order.lpoAttachment ? (
                    <DocRow icon={Paperclip} name={order.lpoAttachment.name} detail={`Customer LPO ${order.lpoNumber}`} />
                  ) : (
                    <li className="py-3 text-sm text-muted-foreground">No LPO copy attached.</li>
                  )}
                  {order.attachments.map((file) => (
                    <DocRow key={file.id} icon={Paperclip} name={file.name} detail={`${Math.max(1, Math.round(file.size / 1024))} KB`} />
                  ))}
                </ul>
              </section>
            </Tabs.Content>
            <Tabs.Content value="activity" className="mt-5 space-y-5 outline-none">
              {order.amendments.length > 0 && (
                <section className="dashboard-card" aria-labelledby="so-amend-title">
                  <h2 id="so-amend-title" className="mb-3 text-sm font-semibold">Amendments</h2>
                  <ol className="space-y-4">
                    {[...order.amendments].reverse().map((am) => (
                      <li key={am.id} className="rounded-2xl border border-border p-4">
                        <p className="text-sm font-medium">{am.reason}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{am.userName} · {dateTime(am.at)}</p>
                        <ul className="mt-3 space-y-1 text-xs">
                          {am.changes.map((change, index) => (
                            <li key={index} className="grid gap-1 sm:grid-cols-[minmax(0,1fr)_auto]">
                              <span className="truncate text-muted-foreground">{change.field}</span>
                              <span className="tabular-nums"><s className="text-muted-foreground">{change.from}</s> → <b>{change.to}</b></span>
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
              <ActivityList entries={order.activity}>
                <h2 className="mb-3 text-sm font-semibold">Activity</h2>
              </ActivityList>
            </Tabs.Content>
          </Tabs.Root>
        </div>
      </div>

      <NoteDialog
        key={`release-${dialog === "release_hold"}`}
        open={dialog === "release_hold"}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Release credit hold"
        description="Say why the hold can be released, e.g. payment received or limit raised. This is logged."
        label="Note"
        confirmLabel="Release hold"
        pending={busy}
        onConfirm={(note) => run("release_hold", note)}
      >
        {order.holdNote && <p className="mb-4 rounded-xl bg-muted/60 px-3 py-2 text-xs">{order.holdNote}</p>}
      </NoteDialog>
      <NoteDialog
        key={`cancel-${dialog === "cancel"}`}
        open={dialog === "cancel"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Cancel ${order.number}`}
        description="Reserved stock and planned dispatches are released. This can't be undone."
        confirmLabel="Cancel order"
        pending={busy}
        onConfirm={(note) => run("cancel", note)}
      />
      <NoteDialog
        key={`close-${dialog === "close_short"}`}
        open={dialog === "close_short"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Close ${order.number} short`}
        description="The undispatched balance is dropped; leftover reservations and planned dispatches are released."
        confirmLabel="Close short"
        pending={busy}
        onConfirm={(note) => run("close_short", note)}
      >
        <ul className="mb-4 space-y-1 rounded-xl bg-muted/60 px-3 py-2 text-xs">
          {order.lines.filter((l) => lineBalance(l) > 0).map((l) => (
            <li key={l.id} className="flex justify-between gap-3"><span className="truncate">{l.description}</span><span className="shrink-0 tabular-nums">{quantity(lineBalance(l))} {l.uom} not delivered</span></li>
          ))}
        </ul>
      </NoteDialog>
      <Modal open={dialog === "record_advance"} onOpenChange={(open) => !open && setDialog(null)} title="Record advance received" description="Records the outstanding advance as received in full.">
        <dl className="totals-list">
          <div><dt>Advance required</dt><dd>{money(required, order.currency)}</dd></div>
          <div><dt>Already received</dt><dd>{money(order.advanceReceived, order.currency)}</dd></div>
          <div><dt>Recording now</dt><dd className="font-semibold">{money(Math.max(0, required - order.advanceReceived), order.currency)}</dd></div>
        </dl>
        {/* TODO: capture amount, date, bank reference and receipt from the Finance module instead of a full-amount mock. */}
        <Button className="mt-6 h-11 w-full" disabled={busy} onClick={() => run("record_advance")}>{busy ? "Saving…" : "Record advance"}</Button>
      </Modal>
    </div>
  );
}

function FinancialSummary({ order, total, required }: { order: SalesOrder; total: number; required: number }) {
  const invoiced = order.invoices.reduce((s, i) => s + i.amount, 0);
  const paid = order.payments.reduce((s, p) => s + p.amount, 0);
  const outstanding = Math.max(0, total - paid);
  return (
    <section className="dashboard-card" aria-labelledby="so-fin-title">
      <h3 id="so-fin-title" className="mb-3 text-sm font-semibold">Financial summary</h3>
      <dl className="totals-list">
        <div><dt>Order total</dt><dd>{money(total, order.currency)}</dd></div>
        <div><dt>Advance</dt><dd>{required ? `${money(order.advanceReceived, order.currency)} / ${money(required, order.currency)}` : "Not required"}</dd></div>
        <div><dt>Invoiced</dt><dd>{money(invoiced, order.currency)}</dd></div>
        <div><dt>Paid</dt><dd>{money(paid, order.currency)}</dd></div>
        <div className="border-t border-border pt-2 font-semibold"><dt>Outstanding</dt><dd className={outstanding > 0 && invoiced > paid ? "text-accent" : undefined}>{money(outstanding, order.currency)}</dd></div>
      </dl>
    </section>
  );
}

function DocRow({ icon: Icon, name, detail, onOpen }: { icon: typeof FileText; name: string; detail: string; onOpen?: () => void }) {
  return (
    <li className="flex items-center gap-3 py-3">
      <span className="list-icon !h-10 !w-10 shrink-0"><Icon size={15} /></span>
      <span className="min-w-0 flex-1">
        <Truncate text={name} className="text-sm font-medium" />
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
      {onOpen && <Button variant="outline" className="h-11" onClick={onOpen}>Open</Button>}
    </li>
  );
}

const ALL_PLANNED = "Every remaining quantity is already on a planned dispatch.";

function CreateDispatchButton({ canCreate, blocked, onCreate }: { canCreate: boolean; blocked: string | null; onCreate: () => void }) {
  if (canCreate)
    return (
      <Button className="h-11" onClick={onCreate}>
        <Truck size={15} /> Create dispatch
      </Button>
    );
  return (
    <Tip label={blocked ?? "Nothing left to dispatch."}>
      <span tabIndex={0} className="inline-flex rounded-full">
        <Button className="pointer-events-none h-11" disabled aria-disabled="true">
          <Truck size={15} /> Create dispatch
        </Button>
      </span>
    </Tip>
  );
}

function DispatchesTab({ order, canCreate, blocked, onCreate }: { order: SalesOrder; canCreate: boolean; blocked: string | null; onCreate: () => void }) {
  const list = useDispatchList({ status: "all", warehouse: "", from: "", to: "", orderId: order.id });
  return (
    <section className="dashboard-card" aria-labelledby="so-ds-title">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="so-ds-title" className="text-sm font-semibold">Dispatches</h2>
        {blocked === ALL_PLANNED ? (
          <p className="text-xs text-muted-foreground">{ALL_PLANNED}</p>
        ) : (
          <CreateDispatchButton canCreate={canCreate} blocked={blocked} onCreate={onCreate} />
        )}
      </div>
      {list.isPending ? (
        <div className="grid gap-3 sm:grid-cols-2" role="status" aria-label="Loading dispatches">
          {[1, 2].map((key) => <div key={key} className="skeleton h-28 w-full" />)}
        </div>
      ) : list.isError ? (
        <DataState error onRetry={() => list.refetch()} />
      ) : !list.data.length ? (
        <div>
          <DataState title="No dispatches yet." />
          {canCreate && (
            <div className="-mt-6 flex justify-center">
              <Button variant="outline" className="h-11" onClick={onCreate}>Plan the first dispatch</Button>
            </div>
          )}
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {list.data.map((ds) => (
            <li key={ds.id}><DispatchCard ds={ds} onOpen={(id) => replaceQuery({ ds: id })} /></li>
          ))}
        </ul>
      )}
    </section>
  );
}

const fulfilmentCols = [
  ["reserved", "Reserved"],
  ["produced", "Produced"],
  ["dispatched", "Dispatched"],
] as const;

function FulfilmentTab({ order }: { order: SalesOrder }) {
  const pct = (value: number, qty: number) => (qty > 0 ? (value / qty) * 100 : 0);
  const open = !terminalOrderStatuses.includes(order.status);
  return (
    <>
      <section className="dashboard-card !p-0 overflow-hidden" aria-labelledby="so-ful-title">
        <h2 id="so-ful-title" className="px-6 pt-5 text-sm font-semibold">Fulfilment by line</h2>
        <div className="desktop-table mt-3">
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th className="text-right">Ordered</th>
                {fulfilmentCols.map(([, label]) => <th key={label}>{label}</th>)}
                <th className="text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((line) => (
                <tr key={line.id}>
                  <td className="max-w-[240px] whitespace-normal py-3">
                    <p className="font-medium">{line.description}</p>
                    <p className="text-[11px] text-muted-foreground">{fulfilmentLabels[line.fulfilment]}</p>
                  </td>
                  <td className="whitespace-nowrap text-right tabular-nums">{quantity(line.qty)} {line.uom}</td>
                  {fulfilmentCols.map(([key, label]) => (
                    <td key={key} className="min-w-[100px]">
                      <span className="text-xs tabular-nums">{quantity(line[key])}</span>
                      <ProgressBar value={pct(line[key], line.qty)} label={`${line.description} ${label.toLowerCase()}`} />
                    </td>
                  ))}
                  <td className={cn("text-right font-medium tabular-nums", lineBalance(line) > 0 && open && "text-accent")}>{quantity(lineBalance(line))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mobile-orders">
          {order.lines.map((line) => (
            <div key={line.id} className="mobile-order">
              <div className="flex justify-between gap-3 text-sm">
                <span className="min-w-0 font-medium">{line.description}</span>
                <span className="shrink-0 tabular-nums">{quantity(line.qty)} {line.uom}</span>
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{fulfilmentLabels[line.fulfilment]} · balance {quantity(lineBalance(line))}</p>
              <dl className="mt-3 grid grid-cols-3 gap-3 text-xs">
                {fulfilmentCols.map(([key, label]) => (
                  <div key={key}>
                    <dt className="flex justify-between text-muted-foreground"><span>{label}</span><span className="tabular-nums">{quantity(line[key])}</span></dt>
                    <dd className="mt-1"><ProgressBar value={pct(line[key], line.qty)} label={`${line.description} ${label.toLowerCase()}`} /></dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </section>
      <section className="dashboard-card" aria-labelledby="so-pr-title">
        <h2 id="so-pr-title" className="mb-3 text-sm font-semibold">Production requests</h2>
        {order.productionRequests.length ? (
          <ul className="divide-y divide-border">
            {order.productionRequests.map((pr) => {
              const line = order.lines.find((l) => l.id === pr.lineId);
              return (
                <li key={pr.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="list-icon !h-10 !w-10 shrink-0"><PackageCheck size={15} /></span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{line?.description ?? "Line removed"}</span>
                      <span className="block text-xs text-muted-foreground">{pr.id.toUpperCase()} · {quantity(pr.qty)} {line?.uom}</span>
                    </span>
                  </span>
                  <span className={cn("status-badge", pr.status === "Completed" ? "status-dispatched" : pr.status === "In progress" ? "status-production" : "status-qc")}><i />{pr.status}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{order.lines.some((l) => l.fulfilment === "mto") ? "Raised when the order is confirmed." : "No Make-to-order lines on this order."}</p>
        )}
      </section>
    </>
  );
}

type StepState = "done" | "current" | "future";
const progressRank: Partial<Record<SalesOrderStatus, number>> = {
  confirmed: 1, on_hold_credit: 1, awaiting_advance: 1, in_production: 2, ready_to_dispatch: 3,
  partially_dispatched: 4, dispatched: 5, partially_invoiced: 6, invoiced: 7, closed: 8,
};

function TrackingCard({ order, required, total }: { order: SalesOrder; required: number; total: number }) {
  const rank = progressRank[order.status] ?? 0;
  const mto = order.lines.filter((l) => l.fulfilment === "mto");
  const allDispatched = order.lines.every((l) => l.dispatched >= l.qty);
  const invoiced = order.invoices.reduce((s, i) => s + i.amount, 0);
  const paid = order.invoices.reduce((s, i) => s + i.paid, 0);
  const firstPayment = order.payments.find((p) => p.kind === "Advance");
  const lastDelivery = order.deliveries[order.deliveries.length - 1];
  const steps: { label: string; done: boolean; detail: string }[] = [
    { label: "Quote approved", done: !!order.quotationId, detail: order.quotationId ? `${order.quotationNumber} Rev ${order.quotationRevision}` : "Direct order, no quotation" },
    { label: "SO confirmed", done: !!order.confirmedAt, detail: order.confirmedAt ? dateTime(order.confirmedAt) : "" },
    { label: "Advance received", done: !!order.confirmedAt && order.advanceReceived >= required, detail: !required ? "Not required" : firstPayment ? `${money(order.advanceReceived, order.currency)} · ${longDate(firstPayment.date)}` : `${money(required, order.currency)} due` },
    { label: "Production", done: rank >= 3 || (!!order.confirmedAt && rank >= 2 && mto.every((l) => l.produced >= l.qty)), detail: mto.length ? `${mto.length} make-to-order line${mto.length === 1 ? "" : "s"}` : "From stock" },
    { label: "QC", done: rank >= 3, detail: "" },
    { label: "Ready", done: rank >= 3, detail: "" },
    { label: "Dispatched", done: rank >= 5 || (rank >= 4 && allDispatched), detail: order.deliveries.length ? `${order.deliveries.length} delivery note${order.deliveries.length === 1 ? "" : "s"}` : "" },
    { label: "Delivered", done: allDispatched && order.deliveries.length > 0 && order.deliveries.every((d) => d.status === "Delivered"), detail: lastDelivery?.status === "Delivered" ? longDate(lastDelivery.date) : "" },
    { label: "Invoiced", done: total > 0 && invoiced >= total, detail: invoiced ? `${money(invoiced, order.currency)} of ${money(total, order.currency)}` : "" },
    { label: "Paid", done: total > 0 && paid >= total, detail: paid ? `${money(paid, order.currency)} received` : "" },
  ];
  const stopped = order.status === "draft" || order.status === "cancelled" || order.status === "closed_short";
  const currentIndex = stopped ? -1 : steps.findIndex((s) => !s.done);
  return (
    <section className="dashboard-card" aria-labelledby="so-track-title">
      <h2 id="so-track-title" className="mb-4 text-sm font-semibold">Tracking</h2>
      {stopped && (
        <p className="mb-4 text-xs text-muted-foreground">
          {order.status === "draft" ? "Tracking starts when the order is confirmed." : `The order was ${order.status === "cancelled" ? "cancelled" : "closed short"}; later steps won't happen.`}
        </p>
      )}
      <ol className="q-track">
        {steps.map((step, index) => {
          const state: StepState = step.done ? "done" : index === currentIndex ? "current" : "future";
          return (
            <li key={step.label} data-state={state} aria-current={state === "current" ? "step" : undefined}>
              <span className="q-track-dot" aria-hidden="true">{state === "done" && <CheckCircle2 size={12} />}</span>
              <div className="min-w-0 pb-5">
                <p className="text-sm font-medium">
                  {step.label}
                  <span className="sr-only"> · {state === "done" ? "completed" : state === "current" ? "in progress" : "not started"}</span>
                </p>
                {step.detail && <p className="mt-0.5 text-xs text-muted-foreground">{step.detail}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function InvoicesTab({ order }: { order: SalesOrder }) {
  return (
    <>
      <section className="dashboard-card" aria-labelledby="so-inv-title">
        <h2 id="so-inv-title" className="mb-3 text-sm font-semibold">Invoices</h2>
        {order.invoices.length ? (
          <ul className="divide-y divide-border">
            {order.invoices.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span>
                  <span className="block font-medium">{inv.number}</span>
                  <span className="block text-xs text-muted-foreground">{longDate(inv.date)}</span>
                </span>
                <span className="text-right">
                  <span className="q-amount block font-medium">{money(inv.amount, order.currency)}</span>
                  <span className={cn("block text-xs", inv.paid >= inv.amount ? "text-muted-foreground" : "text-accent")}>
                    {inv.paid >= inv.amount ? "Paid" : `${money(inv.amount - inv.paid, order.currency)} due`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No invoices yet. They're raised from delivery notes in Finance.</p>
        )}
      </section>
      <section className="dashboard-card" aria-labelledby="so-pay-title">
        <h2 id="so-pay-title" className="mb-3 text-sm font-semibold">Payments</h2>
        {order.payments.length ? (
          <ul className="divide-y divide-border">
            {order.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span>
                  <span className="block font-medium">{p.kind} · {p.reference}</span>
                  <span className="block text-xs text-muted-foreground">{longDate(p.date)}</span>
                </span>
                <span className="q-amount font-medium">{money(p.amount, order.currency)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No payments recorded.</p>
        )}
      </section>
    </>
  );
}
