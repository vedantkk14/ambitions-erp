import { DataState } from "../../../components/ui/async-state";
import { useSalesReservations } from "../hooks";
import { formatStockQty } from "../components";

/** Sales releases these through order cancellation/amendment; Inventory shows the source. */
export function SalesReservations({ itemId }: { itemId?: string }) {
  const rows = useSalesReservations(itemId);
  if (rows.isError) return <DataState error onRetry={() => rows.refetch()} />;
  if (!rows.data?.length) return null;
  return (
    <section className="dashboard-card space-y-3" aria-label="Sales reservations">
      <div><h2 className="text-sm font-semibold">Sales reservations</h2>
        <p className="text-xs text-muted-foreground">Held for customer orders. Amend or cancel the order to release its stock.</p></div>
      <ul className="divide-y divide-border">
        {rows.data.map((row) => <li key={`${row.orderId}/${row.lineId}/${row.location}/${row.batch}`} className="flex items-center justify-between gap-3 py-2 text-sm">
          <div><a className="order-link" href={`#crm/orders/${encodeURIComponent(row.orderId)}`}>Sales order #{row.orderId}</a>
            <p className="text-xs text-muted-foreground">{row.sku} · {row.location}{row.batch && ` · ${row.batch}`}</p></div>
          <span className="tabular-nums">{formatStockQty(row.qty, row.uom)}</span>
        </li>)}
      </ul>
    </section>
  );
}
