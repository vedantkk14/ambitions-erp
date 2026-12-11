import { useMemo, useState } from "react";
import {
  Search,
  CheckCircle2,
  AlertTriangle,
  Info,
  CalendarDays,
  ArrowDownLeft,
  ArrowUpRight,
  Factory,
  ChevronRight,
  Check,
  ExternalLink,
} from "lucide-react";
import { Modal } from "../ui/dialog";
import { Button } from "../ui/button";
import { DataState } from "../ui/async-state";
import {
  useNotifications,
  useProductionOrders,
  usePayments,
  useSalesFunnel,
  useCreateProductionRequest,
  useDashboardSummary,
  useItemOptions,
} from "../../hooks/use-dashboard";
import { useNotificationReads } from "../../hooks/use-notification-reads";
import { newProductionRequestSchema, type ProductionOrder, type NewProductionRequest } from "../../types";
import { StatusBadge, dueText } from "../dashboard/ProductionOrders";
import { currency, compactCurrency, shortDate, dubaiToday } from "../../lib/formatters";
import { navigationGroups } from "./navigation";
import { useAuth } from "../../shared/auth/AuthProvider";
import { ApiError } from "../../api/http";
import { toast } from "../ui/toast";
export type WorkspaceAction =
  | "search"
  | "schedule"
  | "pipeline"
  | "payments"
  | "notifications"
  | "add"
  | "settings"
  | "help"
  | "profile"
  | "revenue"
  | "panels"
  | "orders"
  | "delivery"
  | null;
interface Props {
  action: WorkspaceAction;
  onClose: () => void;
  order: ProductionOrder | null;
  onOrder: (o: ProductionOrder | null) => void;
  /** Hash route of a real page, e.g. "production/work-orders/12". */
  onNavigate: (route: string) => void;
}
const titles: Record<Exclude<WorkspaceAction, null>, string> = {
  search: "Search your workspace",
  schedule: "Production schedule",
  pipeline: "Sales pipeline",
  payments: "Orders & purchases",
  notifications: "Notifications",
  add: "New production request",
  settings: "Workspace settings",
  help: "A little help, right here",
  profile: "Your workspace",
  revenue: "Orders booked this month",
  panels: "Good units produced",
  orders: "Open order book",
  delivery: "On-time production",
};
const descriptions: Partial<Record<Exclude<WorkspaceAction, null>, string>> = {
  add: "Make-to-stock request. Production plans it into work orders from the requests list.",
  payments: "Latest customer orders booked and purchase orders committed · AED",
  schedule: "Open work orders by due date · Asia/Dubai",
  search: "Find a page, work order, customer order or purchase order.",
};
export function WorkspaceDialogs({ action, onClose, order, onOrder, onNavigate }: Props) {
  const { user: identity } = useAuth();
  const go = (route: string) => {
    onClose();
    onNavigate(route);
  };
  const pick = (o: ProductionOrder) => {
    onClose();
    onOrder(o);
  };
  return (
    <>
      <Modal
        open={action !== null}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title={action ? titles[action] : ""}
        description={action ? descriptions[action] : undefined}
      >
        {action === "search" && <SearchPanel onOrder={pick} onNavigate={go} />}
        {action === "notifications" && <NotificationsPanel onNavigate={go} />}
        {action === "schedule" && <SchedulePanel onOrder={pick} onNavigate={go} />}
        {action === "pipeline" && <PipelinePanel onNavigate={go} />}
        {action === "payments" && <PaymentsPanel onNavigate={go} />}
        {action === "add" && <AddRequestPanel onCreated={(id) => go(`production/requests/${id}`)} />}
        {(action === "settings" || action === "profile") && (
          <div className="space-y-5">
            <div className="flex items-center gap-4 rounded-2xl bg-muted p-4">
              <span className="avatar !h-12 !w-12">
                {identity?.full_name
                  .split(/\s+/)
                  .map((part) => part[0])
                  .slice(0, 2)
                  .join("")
                  .toUpperCase()}
              </span>
              <div>
                <p className="font-medium">{identity?.full_name}</p>
                <p className="text-xs text-muted-foreground">{identity?.email}</p>
              </div>
            </div>
            <dl className="details-list">
              <div>
                <dt>Workspace</dt>
                <dd>Ambitions Metal Products LLC</dd>
              </div>
              <div>
                <dt>Location</dt>
                <dd>Dubai Investment Park, UAE</dd>
              </div>
              <div>
                <dt>Currency</dt>
                <dd>AED · UAE Dirham · VAT 5%</dd>
              </div>
              <div>
                <dt>Time zone</dt>
                <dd>Asia/Dubai · GST</dd>
              </div>
            </dl>
            <Button variant="outline" className="w-full" onClick={() => go("account/security")}>
              Password & sign-in security
            </Button>
          </div>
        )}
        {action === "help" && (
          <div className="space-y-5 text-sm">
            <p className="text-muted-foreground">
              Your daily overview of production, sales and purchasing. Every card opens a closer look; use the
              module navigation for the full pages.
            </p>
            <dl className="details-list">
              <div>
                <dt>Search workspace</dt>
                <dd>
                  <kbd>Ctrl</kbd> + <kbd>K</kbd>
                </dd>
              </div>
              <div>
                <dt>Close a dialog</dt>
                <dd>
                  <kbd>Esc</kbd>
                </dd>
              </div>
            </dl>
            <div className="rounded-xl bg-muted p-4">
              <p className="font-medium">Where the numbers come from</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Everything here is live: work orders and output from Production, customer orders, quotations and
                enquiries from CRM & Sales, and purchase orders from Procurement. Invoicing and payments aren’t
                built yet, so money figures are orders booked and purchases committed, not cash. Cards you don’t
                have access to show “Not available”. Data refreshes every minute.
              </p>
            </div>
          </div>
        )}
        {action && ["revenue", "panels", "orders", "delivery"].includes(action) && (
          <MetricPanel metric={action} onNavigate={go} />
        )}
      </Modal>
      <Modal
        open={!!order}
        onOpenChange={(open) => {
          if (!open) onOrder(null);
        }}
        title={order?.id ?? "Work order"}
        description="Work order details"
      >
        {order && (
          <div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Current status</span>
              <StatusBadge status={order.status} />
            </div>
            <dl className="details-list mt-5">
              <div>
                <dt>For</dt>
                <dd>{order.client}</dd>
              </div>
              {order.source && (
                <div>
                  <dt>Raised from</dt>
                  <dd>
                    <button
                      className="text-primary underline-offset-4 hover:underline"
                      onClick={() => {
                        onOrder(null);
                        onNavigate(order.sourceHref);
                      }}
                    >
                      {order.source}
                    </button>
                  </dd>
                </div>
              )}
              <div>
                <dt>Product</dt>
                <dd>{order.product}</dd>
              </div>
              <div>
                <dt>Quantity</dt>
                <dd>{order.quantity}</dd>
              </div>
              <div>
                <dt>Due date</dt>
                <dd>{order.due ? `${dueText(order.due)} ${order.due.slice(0, 4)}` : dueText(order.due)}</dd>
              </div>
            </dl>
            {order.status === "Delayed" && (
              <div className="mt-5 flex gap-3 rounded-xl bg-accent/10 p-4 text-sm">
                <AlertTriangle className="shrink-0 text-accent" size={18} />
                <div>
                  <p className="font-medium">Behind schedule</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {order.reasons.length
                      ? order.reasons.map((r) => r.replace(/_/g, " ").toLowerCase()).join(", ")
                      : "The due date has passed and the work order isn't complete."}
                  </p>
                </div>
              </div>
            )}
            <Button
              variant="outline"
              className="mt-6 w-full"
              onClick={() => {
                onOrder(null);
                onNavigate(`production/work-orders/${order.workOrderId}`);
              }}
            >
              <Factory size={15} />
              Open work order
            </Button>
          </div>
        )}
      </Modal>
    </>
  );
}

const pages = navigationGroups.flatMap((g) =>
  g.path ? [{ label: g.label, path: g.path, group: "" }] : g.sections.flatMap((s) => s.items.map((i) => ({ label: i.label, path: i.path, group: g.label }))),
);

function SearchPanel({ onOrder, onNavigate }: { onOrder: (o: ProductionOrder) => void; onNavigate: (route: string) => void }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const orders = useProductionOrders();
  const activity = usePayments();
  const matchedPages = pages.filter((p) => `${p.label} ${p.group}`.toLowerCase().includes(q)).slice(0, q ? 12 : 8);
  const matchedOrders = (orders.data ?? [])
    .filter((o) => [o.id, o.client, o.product, o.source, o.status].join(" ").toLowerCase().includes(q))
    .slice(0, 8);
  const matchedActivity = (activity.data ?? [])
    .filter((p) => [p.name, p.reference, p.status].join(" ").toLowerCase().includes(q))
    .slice(0, 8);
  return (
    <div>
      <label className="dialog-search">
        <Search size={18} />
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search pages, work orders, customers, suppliers…"
          aria-label="Search workspace"
        />
      </label>
      <p className="eyebrow mt-6 mb-2 text-muted-foreground">Pages</p>
      {matchedPages.length ? (
        <div className="flex flex-wrap gap-2">
          {matchedPages.map((p) => (
            <Button key={p.path} variant="outline" size="sm" onClick={() => onNavigate(p.path)}>
              {p.label}
            </Button>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No matching pages.</p>
      )}
      <p className="eyebrow mt-6 mb-2 text-muted-foreground">Work orders</p>
      {orders.isPending ? (
        <p className="text-sm text-muted-foreground">Loading work orders…</p>
      ) : orders.isError ? (
        <DataState error onRetry={() => orders.refetch()} />
      ) : matchedOrders.length ? (
        matchedOrders.map((o) => (
          <button key={o.workOrderId} className="list-item" onClick={() => onOrder(o)}>
            <span className="list-icon">
              <Factory size={16} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">
                {o.id} · {o.client}
              </span>
              <span className="block truncate text-xs text-muted-foreground">{o.product}</span>
            </span>
            <ChevronRight size={15} />
          </button>
        ))
      ) : (
        <p className="text-sm text-muted-foreground">No matching work orders.</p>
      )}
      {!activity.isError && (
        <>
          <p className="eyebrow mt-6 mb-2 text-muted-foreground">Recent customer & purchase orders</p>
          {activity.isPending ? (
            <p className="text-sm text-muted-foreground">Loading orders…</p>
          ) : matchedActivity.length ? (
            matchedActivity.map((p) => (
              <button key={p.id} className="list-item" onClick={() => onNavigate(p.href)}>
                <span className={`list-icon ${p.direction === "in" ? "text-positive" : "text-accent"}`}>
                  {p.direction === "in" ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{p.reference}</span>
                </span>
                <ChevronRight size={15} />
              </button>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">No matching orders.</p>
          )}
        </>
      )}
    </div>
  );
}

function NotificationsPanel({ onNavigate }: { onNavigate: (route: string) => void }) {
  const { data, isPending, isError, refetch } = useNotifications();
  const { isRead, unread, markAllRead } = useNotificationReads(data);
  return (
    <div>
      {isPending ? (
        <p className="text-sm text-muted-foreground">Loading notifications…</p>
      ) : isError ? (
        <DataState error onRetry={() => refetch()} />
      ) : data?.length ? (
        <>
          <div className="mb-3 flex justify-between text-xs">
            <span className="text-muted-foreground">
              {unread ? `${unread} unread ${unread === 1 ? "update" : "updates"}` : "All caught up"}
            </span>
            {unread > 0 && (
              <button className="font-medium text-positive" onClick={markAllRead}>
                Mark all as read
              </button>
            )}
          </div>
          {data.map((n) => {
            const Icon = n.type === "warning" ? AlertTriangle : n.type === "success" ? CheckCircle2 : Info;
            return (
              <button className="list-item !items-start" key={n.id} onClick={() => onNavigate(n.href)}>
                <span className={`list-icon ${n.type === "warning" ? "text-accent" : "text-positive"}`}>
                  <Icon size={18} />
                </span>
                <span className="flex-1 text-left">
                  <span className="block text-sm font-medium">{n.title}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{n.detail}</span>
                  <span className="mt-2 block text-[11px] text-muted-foreground">{n.time}</span>
                </span>
                {!isRead(n) && <span className="mt-2 h-1.5 w-1.5 rounded-full bg-accent" aria-label="Unread" />}
              </button>
            );
          })}
        </>
      ) : (
        <DataState title="You’re all caught up. Nothing needs attention right now." />
      )}
    </div>
  );
}

function SchedulePanel({ onOrder, onNavigate }: { onOrder: (o: ProductionOrder) => void; onNavigate: (route: string) => void }) {
  const { data, isPending, isError, refetch } = useProductionOrders();
  const open = useMemo(
    () =>
      (data ?? [])
        .filter((o) => o.status !== "Completed")
        .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999")),
    [data],
  );
  const today = dubaiToday();
  return (
    <div>
      {isPending ? (
        <p className="text-sm text-muted-foreground">Loading schedule…</p>
      ) : isError ? (
        <DataState error onRetry={() => refetch()} />
      ) : open.length ? (
        open.map((o) => (
          <button key={o.workOrderId} className="list-item" onClick={() => onOrder(o)}>
            <span className="list-icon">
              <CalendarDays size={17} />
            </span>
            <span className="flex-1 text-left">
              <span className="block text-sm font-medium">
                {o.id} · {o.client}
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">
                {o.due === today ? "Due today" : `Due ${dueText(o.due)}`} · {o.product} · {o.quantity}
              </span>
            </span>
            <StatusBadge status={o.status} />
          </button>
        ))
      ) : (
        <DataState title="No open work orders." />
      )}
      <Button variant="outline" className="mt-3 w-full" onClick={() => onNavigate("production/capacity")}>
        Open capacity planner
      </Button>
    </div>
  );
}

function PipelinePanel({ onNavigate }: { onNavigate: (route: string) => void }) {
  const { data, isPending, isError, refetch } = useSalesFunnel();
  return (
    <div>
      {isPending ? (
        <p className="text-sm text-muted-foreground">Loading pipeline…</p>
      ) : isError ? (
        <DataState error onRetry={() => refetch()} />
      ) : data?.stages.length ? (
        data.stages.map((stage) => (
          <button
            className="mb-3 block w-full rounded-2xl border border-border p-4 text-left hover:bg-muted/50"
            key={stage.stage}
            onClick={() => onNavigate(stage.route)}
          >
            <div className="flex justify-between text-sm">
              <span className="font-medium">{stage.stage}</span>
              <b>{compactCurrency(stage.value)}</b>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full" style={{ width: `${stage.percent}%`, background: stage.color }} />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {stage.count} open · {stage.unit === "enquiry" ? "value of quotations raised on them" : "value in AED"}
            </p>
          </button>
        ))
      ) : (
        <DataState />
      )}
      {data && data.winRate !== null && (
        <p className="mb-3 text-xs text-muted-foreground">
          Win rate {Math.round(data.winRate)}% · {data.won} won of {data.decided} decided enquiries in the last{" "}
          {data.windowDays} days.
        </p>
      )}
      <Button className="mt-3 w-full" onClick={() => onNavigate("crm/enquiries")}>
        Open enquiry dashboard
      </Button>
    </div>
  );
}

function PaymentsPanel({ onNavigate }: { onNavigate: (route: string) => void }) {
  const { data, isPending, isError, refetch } = usePayments();
  return (
    <div>
      {isPending ? (
        <p className="text-sm text-muted-foreground">Loading orders…</p>
      ) : isError ? (
        <DataState error onRetry={() => refetch()} />
      ) : data?.length ? (
        data.map((p) => (
          <button className="list-item w-full" key={p.id} onClick={() => onNavigate(p.href)}>
            <span className={`list-icon ${p.direction === "in" ? "text-positive" : "text-accent"}`}>
              {p.direction === "in" ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}
            </span>
            <span className="flex-1 text-left">
              <span className="block text-sm font-medium">{p.name}</span>
              <span className="mt-1 block text-xs text-muted-foreground">
                {p.direction === "in" ? "Customer order" : "Purchase order"} · {p.reference}
              </span>
              <span className="mt-1 block text-[11px] capitalize text-muted-foreground">
                {shortDate(p.date)} · {p.status}
              </span>
            </span>
            <span className={`text-sm font-semibold ${p.direction === "in" ? "text-positive" : ""}`}>
              {currency(p.amount)}
            </span>
          </button>
        ))
      ) : (
        <DataState title="No customer or purchase orders yet." />
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Invoicing and payment receipts aren’t built yet, so these are order values, not money received or paid.
      </p>
    </div>
  );
}

const PRIORITIES: NewProductionRequest["priority"][] = ["LOW", "NORMAL", "HIGH", "URGENT"];
interface RequestForm {
  item: number | null;
  qty: string;
  requiredBy: string;
  priority: NewProductionRequest["priority"];
  notes: string;
}
function AddRequestPanel({ onCreated }: { onCreated: (id: number) => void }) {
  const items = useItemOptions();
  const [form, setForm] = useState<RequestForm>({ item: null, qty: "", requiredBy: "", priority: "NORMAL", notes: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useCreateProductionRequest();
  const selected = items.data?.find((i) => i.id === form.item);
  const update = (patch: Partial<RequestForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors({});
  };
  const serverError =
    mutation.error instanceof ApiError
      ? mutation.error.status === 403
        ? "You don't have permission to create production requests."
        : mutation.error.message
      : mutation.isError
        ? "Unable to create the request. Please try again."
        : null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const result = newProductionRequestSchema.safeParse({ ...form, item: form.item ?? 0, uom: selected?.uom ?? 0 });
        if (!result.success) {
          setErrors(Object.fromEntries(result.error.issues.map((issue) => [String(issue.path[0]), issue.message])));
          return;
        }
        if (result.data.requiredBy < dubaiToday()) {
          setErrors({ requiredBy: "The required-by date can't be in the past." });
          return;
        }
        mutation.mutate(result.data, {
          onSuccess: (created) => {
            toast({ title: `Production request ${created.number} created.` });
            onCreated(created.id);
          },
        });
      }}
      className="space-y-4"
      noValidate
    >
      <label className="form-field">
        <span>Item to make</span>
        <select
          aria-label="Item to make"
          value={form.item ?? ""}
          onChange={(e) => update({ item: e.target.value ? Number(e.target.value) : null })}
          aria-invalid={!!errors.item}
          disabled={items.isPending || items.isError}
        >
          <option value="">{items.isPending ? "Loading items…" : items.isError ? "Couldn’t load items" : "Choose an item"}</option>
          {items.data?.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </select>
        {(errors.item || errors.uom) && <span className="!text-accent text-xs">{errors.item ?? errors.uom}</span>}
      </label>
      <label className="form-field">
        <span>Quantity{selected?.uomCode ? ` (${selected.uomCode})` : ""}</span>
        <input
          aria-label="Quantity"
          inputMode="decimal"
          value={form.qty}
          onChange={(e) => update({ qty: e.target.value })}
          placeholder="e.g. 120"
          aria-invalid={!!errors.qty}
        />
        {errors.qty && <span className="!text-accent text-xs">{errors.qty}</span>}
      </label>
      <label className="form-field">
        <span>Required by</span>
        <input
          aria-label="Required by"
          type="date"
          min={dubaiToday()}
          value={form.requiredBy}
          onChange={(e) => update({ requiredBy: e.target.value })}
          aria-invalid={!!errors.requiredBy}
        />
        {errors.requiredBy && <span className="!text-accent text-xs">{errors.requiredBy}</span>}
      </label>
      <label className="form-field">
        <span>Priority</span>
        <select
          aria-label="Priority"
          value={form.priority}
          onChange={(e) => update({ priority: e.target.value as RequestForm["priority"] })}
        >
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {p.charAt(0) + p.slice(1).toLowerCase()}
            </option>
          ))}
        </select>
      </label>
      <label className="form-field">
        <span>Notes (optional)</span>
        <input
          aria-label="Notes"
          value={form.notes}
          onChange={(e) => update({ notes: e.target.value })}
          placeholder="e.g. Buffer stock for the January projects"
          aria-invalid={!!errors.notes}
        />
        {errors.notes && <span className="!text-accent text-xs">{errors.notes}</span>}
      </label>
      {serverError && (
        <p role="alert" className="text-sm text-accent">
          {serverError}
        </p>
      )}
      <Button type="submit" disabled={mutation.isPending} className="w-full !mt-6">
        <Check size={16} />
        {mutation.isPending ? "Creating request…" : "Create production request"}
      </Button>
    </form>
  );
}

function MetricPanel({ metric, onNavigate }: { metric: string; onNavigate: (route: string) => void }) {
  const { data, isPending, isError, refetch } = useDashboardSummary();
  const content = data?.kpis.find((kpi) => kpi.id === metric);
  if (isPending) return <p className="text-sm text-muted-foreground">Loading metric…</p>;
  if (isError) return <DataState error onRetry={() => refetch()} />;
  if (!content) return <DataState />;
  return (
    <div>
      <p className="text-4xl font-semibold tracking-tight">{content.value}</p>
      <p className="mt-2 text-sm text-muted-foreground">{content.caption}</p>
      <p className="mt-5 text-sm leading-relaxed text-muted-foreground">{content.description}</p>
      {content.route && (
        <Button className="mt-6 w-full" onClick={() => onNavigate(content.route!)}>
          <ExternalLink size={16} />
          Open {content.module.toLowerCase()}
        </Button>
      )}
    </div>
  );
}
