import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { ClassificationPrintLine } from "../../components/masters/SalesClassification";
import { PrintSheet } from "../../components/sales/PrintSheet";
import { useSalesOrder, useSalesOrderLookups } from "../../hooks/useSalesOrders";
import { go } from "../../lib/route";
import { longDate, money } from "../../lib/formatters";
import { documentTotals } from "../../lib/salesMath";
import { advanceRequired } from "../../lib/salesOrderRules";
import { base } from "./shared";

export function SalesOrderPrintPage({ id }: { id: string }) {
  const order = useSalesOrder(id);
  const lookups = useSalesOrderLookups();
  if (order.isPending || lookups.isPending) return <CardSkeleton className="!min-h-[600px]" />;
  if (order.isError || lookups.isError)
    return (
      <div className="dashboard-card">
        <DataState error onRetry={() => (order.isError ? order.refetch() : lookups.refetch())} />
      </div>
    );
  const o = order.data;
  const customer = lookups.data.customers.find((c) => c.id === o.customerId);
  const contact = customer?.contacts.find((c) => c.id === o.contactId);
  const advance = advanceRequired(o, documentTotals(o.lines).total);
  const label = "text-[8pt] font-semibold uppercase tracking-wider text-[#5b665e]";
  return (
    <PrintSheet
      title={o.status === "draft" ? "Sales Order (Draft)" : "Sales Order"}
      number={o.number}
      meta={[
        ["Order date", longDate(o.orderDate)],
        ["Delivery date", longDate(o.deliveryDate)],
        ["Your LPO", o.lpoNumber ? `${o.lpoNumber}${o.lpoDate ? ` · ${longDate(o.lpoDate)}` : ""}` : "—"],
      ]}
      billTo={
        <>
          <p className={label}>Customer</p>
          <p className="mt-1 font-semibold">{o.customerName}</p>
          {customer && <p>{customer.city}, {customer.country}</p>}
          {contact && <p>Attn: {contact.name} · {contact.phone}</p>}
          <p>TRN: {customer?.trn ?? "—"}</p>
        </>
      }
      project={
        <>
          <p className={label}>Project & delivery</p>
          <p className="mt-1 font-semibold">{o.projectName || "—"}</p>
          {o.siteAddress && <p>Deliver to: {o.siteAddress}</p>}
          <ClassificationPrintLine value={o} />
          {o.quotationNumber && <p>Ref: {o.quotationNumber} Rev {o.quotationRevision}</p>}
          <p>Currency: {o.currency}</p>
        </>
      }
      lines={o.lines}
      currency={o.currency}
      useSections={o.useSections}
      footerRows={[
        ["Payment terms", o.paymentTerms || "—"],
        ["Advance", advance ? `${money(advance, o.currency)}${o.advanceType === "percent" ? ` (${o.advanceValue}%)` : ""} before production` : "Not required"],
      ]}
      notes={o.notes}
      signedBy={o.salespersonName}
      onBack={() => go(`${base}/${o.id}`)}
    />
  );
}
