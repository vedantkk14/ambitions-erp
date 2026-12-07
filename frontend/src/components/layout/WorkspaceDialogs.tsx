import { useState } from "react";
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
} from "lucide-react";
import { Modal } from "../ui/dialog";
import { Button } from "../ui/button";
import { DataState } from "../ui/async-state";
import {
  useNotifications,
  useProductionOrders,
  usePayments,
  useSalesFunnel,
  useCreateProductionOrder,
  useDashboardSummary,
} from "../../hooks/use-dashboard";
import {
  newOrderSchema,
  type ProductionOrder,
  type NewOrder,
  type Module,
} from "../../types";
import { StatusBadge } from "../dashboard/ProductionOrders";
import { currency, compactCurrency, shortDate } from "../../lib/formatters";
import { navigation } from "./NavPill";
import { useAuth } from "../../shared/auth/AuthProvider";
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
  onNavigate: (m: Module) => void;
}
const titles: Record<Exclude<WorkspaceAction, null>, string> = {
  search: "Search your workspace",
  schedule: "Today’s production schedule",
  pipeline: "Sales pipeline",
  payments: "Payments",
  notifications: "Notifications",
  add: "Create production order",
  settings: "Workspace settings",
  help: "A little help, right here",
  profile: "Your workspace",
  revenue: "Revenue this month",
  panels: "Fence panel production",
  orders: "Open order book",
  delivery: "Delivery performance",
};
export function WorkspaceDialogs({
  action,
  onClose,
  order,
  onOrder,
  onNavigate,
}: Props) {
  const { user: identity } = useAuth();
  return (
    <>
      <Modal
        open={action !== null}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title={action ? titles[action] : ""}
        description={
          action === "add"
            ? "Create a demo work order. Changes last for this browser session."
            : action === "payments"
              ? "Recent money movements · all amounts in AED"
              : action === "schedule"
                ? "Dubai Investment Park · Gulf Standard Time"
                : action === "search"
                  ? "Find a module, production order, client, or product."
                  : undefined
        }
      >
        {action === "search" && (
          <SearchPanel
            onOrder={(o) => {
              onClose();
              onOrder(o);
            }}
            onNavigate={(m) => {
              onClose();
              onNavigate(m);
            }}
          />
        )}
        {action === "notifications" && (
          <NotificationsPanel
            onAttention={() => {
              onClose();
              onNavigate("Manufacturing");
            }}
          />
        )}
        {action === "schedule" && (
          <SchedulePanel
            onOrder={(o) => {
              onClose();
              onOrder(o);
            }}
          />
        )}
        {action === "pipeline" && (
          <PipelinePanel
            onBoard={() => {
              onClose();
              onNavigate("Sales");
            }}
          />
        )}
        {action === "payments" && <PaymentsPanel />}
        {action === "add" && (
          <AddOrderPanel
            onCreated={(o) => {
              onClose();
              onOrder(o);
            }}
          />
        )}
        {(action === "settings" || action === "profile") && (
          <div className="space-y-5">
            <div className="flex items-center gap-4 rounded-2xl bg-muted p-4">
              <span className="avatar !h-12 !w-12">{identity?.full_name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase()}</span>
              <div>
                <p className="font-medium">{identity?.full_name}</p>
                <p className="text-xs text-muted-foreground">
                  {identity?.email}
                </p>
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
                <dd>AED · UAE Dirham</dd>
              </div>
              <div>
                <dt>Time zone</dt>
                <dd>Asia/Dubai · GST</dd>
              </div>
            </dl>
          </div>
        )}
        {action === "help" && (
          <div className="space-y-5 text-sm">
            <p className="text-muted-foreground">
              Your daily overview of production, cash, and sales. Every card
              opens a closer look; use the module navigation to explore the rest
              of your workspace.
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
              <div>
                <dt>Switch module</dt>
                <dd>Arrow keys in navigation</dd>
              </div>
            </dl>
            <div className="rounded-xl bg-muted p-4">
              <p className="font-medium">You’re exploring a frontend demo.</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                All information is sample data. New orders are kept in memory
                and reset when you refresh. No payments, emails, or production
                actions are sent.
              </p>
            </div>
          </div>
        )}
        {action &&
          ["revenue", "panels", "orders", "delivery"].includes(action) && (
            <MetricPanel
              metric={action}
              onNavigate={(m) => {
                onClose();
                onNavigate(m);
              }}
            />
          )}
      </Modal>
      <Modal
        open={!!order}
        onOpenChange={(open) => {
          if (!open) onOrder(null);
        }}
        title={order?.id ?? "Production order"}
        description="Production order details"
      >
        {order && (
          <div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">
                Current status
              </span>
              <StatusBadge status={order.status} />
            </div>
            <dl className="details-list mt-5">
              <div>
                <dt>Client</dt>
                <dd>{order.client}</dd>
              </div>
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
                <dd>{shortDate(order.due)} 2026</dd>
              </div>
              <div>
                <dt>Location</dt>
                <dd>Dubai Investment Park</dd>
              </div>
            </dl>
            {order.status === "Delayed" && (
              <div className="mt-5 flex gap-3 rounded-xl bg-accent/10 p-4 text-sm">
                <AlertTriangle className="shrink-0 text-accent" size={18} />
                <div>
                  <p className="font-medium">Awaiting material</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Steel coils are below the required quantity. The procurement
                    team is following up on the next delivery.
                  </p>
                </div>
              </div>
            )}
            <Button
              variant="outline"
              className="mt-6 w-full"
              onClick={() => {
                onOrder(null);
                onNavigate("Manufacturing");
              }}
            >
              <Factory size={15} />
              Open manufacturing workspace
            </Button>
          </div>
        )}
      </Modal>
    </>
  );
}
function SearchPanel({
  onOrder,
  onNavigate,
}: {
  onOrder: (o: ProductionOrder) => void;
  onNavigate: (m: Module) => void;
}) {
  const [query, setQuery] = useState("");
  const { data, isPending, isError, refetch } = useProductionOrders();
  const matches = data?.filter((o) =>
    Object.values(o).join(" ").toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <div>
      <label className="dialog-search">
        <Search size={18} />
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search orders, clients, modules…"
          aria-label="Search workspace"
        />
      </label>
      <p className="eyebrow mt-6 mb-2 text-muted-foreground">Modules</p>
      <div className="flex flex-wrap gap-2">
        {navigation
          .filter((n) => n.label.toLowerCase().includes(query.toLowerCase()))
          .map((n) => (
            <Button
              key={n.label}
              variant="outline"
              size="sm"
              onClick={() => onNavigate(n.label)}
            >
              {n.label}
            </Button>
          ))}
      </div>
      <p className="eyebrow mt-6 mb-2 text-muted-foreground">
        Production orders
      </p>
      {isPending ? (
        <p className="text-sm text-muted-foreground">Loading orders…</p>
      ) : isError ? (
        <DataState error onRetry={() => refetch()} />
      ) : matches?.length ? (
        matches.map((o) => (
          <button key={o.id} className="list-item" onClick={() => onOrder(o)}>
            <span className="list-icon">
              <Factory size={16} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">
                {o.id} · {o.client}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {o.product}
              </span>
            </span>
            <ChevronRight size={15} />
          </button>
        ))
      ) : (
        <DataState title="No matching orders found." />
      )}
    </div>
  );
}
function NotificationsPanel({ onAttention }: { onAttention: () => void }) {
  const { data, isPending, isError, refetch } = useNotifications();
  const [read, setRead] = useState(false);
  return (
    <div>
      {isPending ? (
        <p>Loading notifications…</p>
      ) : isError ? (
        <DataState error onRetry={() => refetch()} />
      ) : data?.length ? (
        <>
          <div className="mb-3 flex justify-between text-xs">
            <span className="text-muted-foreground">
              {read ? "All caught up" : "3 unread updates"}
            </span>
            <button
              className="font-medium text-positive"
              onClick={() => setRead(true)}
            >
              {read ? "Read" : "Mark all as read"}
            </button>
          </div>
          {data.map((n) => {
            const Icon =
              n.type === "warning"
                ? AlertTriangle
                : n.type === "success"
                  ? CheckCircle2
                  : Info;
            return (
              <button
                className="list-item !items-start"
                key={n.id}
                onClick={onAttention}
              >
                <span
                  className={`list-icon ${n.type === "warning" ? "text-accent" : "text-positive"}`}
                >
                  <Icon size={18} />
                </span>
                <span className="flex-1 text-left">
                  <span className="block text-sm font-medium">{n.title}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                    {n.detail}
                  </span>
                  <span className="mt-2 block text-[11px] text-muted-foreground">
                    {n.time}
                  </span>
                </span>
                {!read && (
                  <span className="mt-2 h-1.5 w-1.5 rounded-full bg-accent" />
                )}
              </button>
            );
          })}
        </>
      ) : (
        <DataState title="You’re all caught up." />
      )}
    </div>
  );
}
function SchedulePanel({ onOrder }: { onOrder: (o: ProductionOrder) => void }) {
  const { data, isPending, isError, refetch } = useProductionOrders();
  return (
    <div>
      {isPending ? (
        <p>Loading schedule…</p>
      ) : isError ? (
        <DataState error onRetry={() => refetch()} />
      ) : data?.length ? (
        data.map((o) => (
          <button key={o.id} className="list-item" onClick={() => onOrder(o)}>
            <span className="list-icon">
              <CalendarDays size={17} />
            </span>
            <span className="flex-1 text-left">
              <span className="block text-sm font-medium">
                {o.id} · {o.client}
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">
                Due {shortDate(o.due)} · {o.product}
              </span>
            </span>
            <StatusBadge status={o.status} />
          </button>
        ))
      ) : (
        <DataState />
      )}
    </div>
  );
}
function PipelinePanel({ onBoard }: { onBoard: () => void }) {
  const { data, isPending, isError, refetch } = useSalesFunnel();
  return (
    <div>
      {isPending ? (
        <p>Loading pipeline…</p>
      ) : isError ? (
        <DataState error onRetry={() => refetch()} />
      ) : (
        data?.map((stage) => (
          <div
            className="mb-3 rounded-2xl border border-border p-4"
            key={stage.stage}
          >
            <div className="flex justify-between text-sm">
              <span className="font-medium">{stage.stage}</span>
              <b>{compactCurrency(stage.value)}</b>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full"
                style={{ width: `${stage.percent}%`, background: stage.color }}
              />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {stage.count} opportunities
            </p>
          </div>
        ))
      )}
      <Button className="mt-3 w-full" onClick={onBoard}>
        Open sales workspace
      </Button>
    </div>
  );
}
function PaymentsPanel() {
  const { data, isPending, isError, refetch } = usePayments();
  return (
    <div>
      {isPending ? (
        <p>Loading payments…</p>
      ) : isError ? (
        <DataState error onRetry={() => refetch()} />
      ) : data?.length ? (
        data.map((p) => (
          <div className="list-item" key={p.id}>
            <span
              className={`list-icon ${p.direction === "in" ? "text-positive" : "text-accent"}`}
            >
              {p.direction === "in" ? (
                <ArrowDownLeft size={18} />
              ) : (
                <ArrowUpRight size={18} />
              )}
            </span>
            <span className="flex-1">
              <span className="block text-sm font-medium">{p.name}</span>
              <span className="mt-1 block text-xs text-muted-foreground">
                {p.reference}
              </span>
              <span className="mt-1 block text-[11px] text-muted-foreground">
                {shortDate(p.date)} · {p.status}
              </span>
            </span>
            <span
              className={`text-sm font-semibold ${p.direction === "in" ? "text-positive" : ""}`}
            >
              {p.direction === "in" ? "+" : "−"}
              {currency(p.amount)}
            </span>
          </div>
        ))
      ) : (
        <DataState />
      )}
    </div>
  );
}
function AddOrderPanel({
  onCreated,
}: {
  onCreated: (order: ProductionOrder) => void;
}) {
  const [form, setForm] = useState<NewOrder>({
    client: "",
    product: "",
    quantity: "",
    due: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useCreateProductionOrder();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const result = newOrderSchema.safeParse(form);
        if (!result.success) {
          setErrors(
            Object.fromEntries(
              result.error.issues.map((issue) => [
                issue.path[0],
                issue.message,
              ]),
            ),
          );
          return;
        }
        setErrors({});
        mutation.mutate(result.data, { onSuccess: (r) => onCreated(r.data) });
      }}
      className="space-y-4"
    >
      {[
        {
          key: "client",
          label: "Client name",
          placeholder: "e.g. Al Naboodah Group",
        },
        {
          key: "product",
          label: "Product",
          placeholder: "e.g. Chain link fence · 2.4 m",
        },
        { key: "quantity", label: "Quantity", placeholder: "e.g. 1,200 m" },
        { key: "due", label: "Due date", placeholder: "" },
      ].map((field) => (
        <label key={field.key} className="form-field">
          <span>{field.label}</span>
          <input
            aria-label={field.label}
            type={field.key === "due" ? "date" : "text"}
            value={form[field.key as keyof NewOrder]}
            onChange={(e) => setForm({ ...form, [field.key]: e.target.value })}
            placeholder={field.placeholder}
            aria-invalid={!!errors[field.key]}
            aria-describedby={
              errors[field.key] ? `error-${field.key}` : undefined
            }
          />
          {errors[field.key] && (
            <span id={`error-${field.key}`} className="!text-accent text-xs">
              {errors[field.key]}
            </span>
          )}
        </label>
      ))}
      {mutation.isError && (
        <p role="alert" className="text-sm text-accent">
          Unable to create the order. Please try again.
        </p>
      )}
      <Button
        type="submit"
        disabled={mutation.isPending}
        className="w-full !mt-6"
      >
        <Check size={16} />
        {mutation.isPending ? "Creating order…" : "Create demo order"}
      </Button>
    </form>
  );
}
function MetricPanel({
  metric,
  onNavigate,
}: {
  metric: string;
  onNavigate: (m: Module) => void;
}) {
  const { data, isPending, isError, refetch } = useDashboardSummary();
  const content = data?.kpis.find((kpi) => kpi.id === metric);
  if (isPending)
    return <p className="text-sm text-muted-foreground">Loading metric…</p>;
  if (isError) return <DataState error onRetry={() => refetch()} />;
  if (!content) return <DataState />;
  return (
    <div>
      <p className="text-4xl font-semibold tracking-tight">{content.value}</p>
      <p className="mt-5 text-sm leading-relaxed text-muted-foreground">
        {content.description}
      </p>
      <Button
        className="mt-6 w-full"
        onClick={() => onNavigate(content.module)}
      >
        <ChevronRight size={16} />
        Open {content.module.toLowerCase()}
      </Button>
    </div>
  );
}
