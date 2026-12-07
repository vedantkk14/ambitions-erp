import { useEffect } from "react";
import { useMasterList } from "../../hooks/useMasters";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { useDispatch } from "../../hooks/useDispatches";
import { useSalesOrder, useSalesOrderLookups } from "../../hooks/useSalesOrders";
import { go } from "../../lib/route";
import { dateTime, longDate, quantity } from "../../lib/formatters";
import { base } from "./shared";

/** A4 delivery note for a loaded dispatch: quantities only, no prices. */
export function DeliveryNotePrintPage({ id }: { id: string }) {
  const dispatch = useDispatch(id);
  const order = useSalesOrder(dispatch.data?.salesOrderId);
  const lookups = useSalesOrderLookups();
  useEffect(() => {
    document.body.classList.add("printing-quote");
    return () => document.body.classList.remove("printing-quote");
  }, []);
  if (dispatch.isPending || order.isPending || lookups.isPending) return <CardSkeleton className="!min-h-[600px]" />;
  if (dispatch.isError || order.isError || lookups.isError)
    return (
      <div className="dashboard-card">
        <DataState error onRetry={() => { void dispatch.refetch(); void order.refetch(); void lookups.refetch(); }} />
      </div>
    );
  const ds = dispatch.data;
  const o = order.data;
  if (!ds.deliveryNoteNo)
    return (
      <div className="dashboard-card">
        <DataState title={`${ds.dispatchNo} has no delivery note yet. It's issued when the dispatch is loaded.`} />
        <div className="-mt-6 flex justify-center pb-4">
          <Button variant="outline" className="h-11" onClick={() => go(`${base}?view=dispatch&ds=${ds.id}`)}>Open dispatch</Button>
        </div>
      </div>
    );
  const customer = lookups.data.customers.find((c) => c.id === o.customerId);
  const contact = customer?.contacts.find((c) => c.id === o.contactId);
  const label = "text-[8pt] font-semibold uppercase tracking-wider text-[#5b665e]";
  return (
    <div className="space-y-5">
      <div className="q-no-print flex flex-wrap items-center justify-between gap-3">
        <Button variant="outline" className="h-11" onClick={() => go(`${base}/${o.id}`)}>
          <ArrowLeft size={15} /> Back
        </Button>
        <Button className="h-11" onClick={() => window.print()}>
          <Printer size={15} /> Print or save as PDF
        </Button>
      </div>
      <div className="quote-sheet-wrap">
        <article className="quote-sheet" aria-label={`Delivery note ${ds.deliveryNoteNo} print preview`}>
          <header className="quote-letterhead">
            <div>
              <p className="quote-wordmark">AMBITIONS</p>
              <p className="mt-1 text-[8.5pt]">Ambitions Metal Products LLC</p>
              <p className="text-[8pt] text-[#5b665e]">Dubai Investment Park, Dubai, UAE · TRN 100000000000003</p>
            </div>
            <div className="text-right">
              <p className="text-[15pt] font-semibold tracking-wide">DELIVERY NOTE</p>
              <p className="mt-1 font-medium">{ds.deliveryNoteNo}</p>
              <p>Date: {longDate(ds.loadedAt ? ds.loadedAt.slice(0, 10) : ds.plannedDate)}</p>
              <p>Dispatch: {ds.dispatchNo}</p>
              <p>Our order: {o.number}</p>
              {o.lpoNumber && <p>Your LPO: {o.lpoNumber}</p>}
            </div>
          </header>
          <section className="mt-5 grid grid-cols-2 gap-6">
            <div>
              <p className={label}>Deliver to</p>
              <p className="mt-1 font-semibold">{o.customerName}</p>
              <p>{ds.siteAddress || o.siteAddress || "—"}</p>
              {contact && <p>Attn: {contact.name} · {contact.phone}</p>}
              {o.projectName && <p>Project: {o.projectName}</p>}
            </div>
            <div>
              <p className={label}>Transport</p>
              <p className="mt-1">From: {ds.warehouse}</p>
              <p>Vehicle: {ds.vehicleNo || "—"} ({ds.transporter})</p>
              <p>Driver: {ds.driverName || "—"}{ds.driverPhone && ` · ${ds.driverPhone}`}</p>
            </div>
          </section>
          <table className="mt-6">
            <thead>
              <tr>
                <th className="w-8">#</th>
                <th>Description</th>
                <th>Batch</th>
                <th className="text-right">Bundles</th>
                <th className="text-right">Qty</th>
                <th>UOM</th>
              </tr>
            </thead>
            <tbody>
              {ds.lines.map((line, index) => (
                <tr key={line.soLineId}>
                  <td>{index + 1}</td>
                  <td className="font-medium">{line.description}</td>
                  <td>{line.batchNo || "—"}</td>
                  <td className="text-right tabular-nums">{line.bundles || "—"}</td>
                  <td className="text-right tabular-nums">{quantity(line.qty)}</td>
                  <td>{line.uom}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <HandlingNotes itemIds={ds.lines.map((line) => line.itemId)} />
          {ds.pod && (
            <section className="mt-5 text-[8.5pt]">
              <p className="font-semibold">Proof of delivery</p>
              <p>Received by {ds.pod.receiverName} on {dateTime(ds.pod.receivedAt)}. Short {quantity(ds.pod.shortQty)}, damaged {quantity(ds.pod.damagedQty)}.</p>
              {ds.pod.notes && <p className="whitespace-pre-line">{ds.pod.notes}</p>}
            </section>
          )}
          <p className="mt-6 text-[8.5pt]">Goods received in good order and condition unless noted above. Report shortages or damage on this note at the time of delivery.</p>
          <footer className="mt-12 grid grid-cols-3 gap-8 text-[8.5pt]">
            <div className="border-t border-[#18211b] pt-2">Issued by (store)</div>
            <div className="border-t border-[#18211b] pt-2">Driver<br />{ds.driverName}</div>
            <div className="border-t border-[#18211b] pt-2">Received by (name, signature, stamp, date)</div>
          </footer>
        </article>
      </div>
    </div>
  );
}

/** Storage/handling instructions from the storage-condition master, one line per distinct note. */
function HandlingNotes({ itemIds }: { itemIds: (string | null)[] }) {
  const items = useSalesOrderLookups().data?.items ?? [];
  const conditions = useMasterList("storage-conditions").data;
  const notes = new Map<string, string>();
  for (const id of itemIds) {
    const item = items.find((i) => i.id === id);
    const condition = conditions?.find((c) => c.id === item?.storageConditionId);
    const text = String(condition?.handling_notes ?? "").trim();
    if (condition && text && !notes.has(condition.name)) notes.set(condition.name, text);
  }
  if (!notes.size) return null;
  return (
    <section className="mt-5 text-[8.5pt]">
      <p className="font-semibold">Handling instructions</p>
      <ul className="mt-1 list-disc pl-4">
        {[...notes].map(([name, text]) => <li key={name}><b>{name}:</b> {text}</li>)}
      </ul>
    </section>
  );
}
