import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { ClassificationPrintLine } from "../../components/masters/SalesClassification";
import { GeographyPrintLine } from "../../components/masters/QuoteGeography";
import { PrintSheet } from "../../components/sales/PrintSheet";
import { useQuotation, useQuotationLookups } from "../../hooks/useQuotations";
import { go } from "../../lib/route";
import { longDate } from "../../lib/formatters";

export function QuotationPrintPage({ id }: { id: string }) {
  const quote = useQuotation(id);
  const lookups = useQuotationLookups();
  if (quote.isPending || lookups.isPending) return <CardSkeleton className="!min-h-[600px]" />;
  if (quote.isError || lookups.isError)
    return (
      <div className="dashboard-card">
        <DataState error onRetry={() => (quote.isError ? quote.refetch() : lookups.refetch())} />
      </div>
    );
  const q = quote.data;
  const customer = lookups.data.customers.find((c) => c.id === q.customerId);
  const contact = customer?.contacts.find((c) => c.id === q.contactId);
  return (
    <PrintSheet
      title="Quotation"
      number={`${q.number} · Rev ${q.revision}`}
      meta={[["Date", longDate(q.date)], ["Valid until", longDate(q.validUntil)]]}
      billTo={
        <>
          <p className="text-[8pt] font-semibold uppercase tracking-wider text-[#5b665e]">Prepared for</p>
          <p className="mt-1 font-semibold">{q.customerName}</p>
          {customer && <p>{customer.city}, {customer.country}</p>}
          {contact && <p>Attn: {contact.name} · {contact.phone}</p>}
          <p>TRN: {customer?.trn ?? "—"}</p>
        </>
      }
      project={
        <>
          <p className="text-[8pt] font-semibold uppercase tracking-wider text-[#5b665e]">Project</p>
          <p className="mt-1 font-semibold">{q.projectName || "—"}</p>
          {q.siteLocation && <p>Site: {q.siteLocation}</p>}
          <GeographyPrintLine value={q} />
          <ClassificationPrintLine value={q} />
          {q.enquiryRef && <p>Your ref: {q.enquiryRef}</p>}
          <p>Price basis: {q.priceBasis} · {q.currency}</p>
        </>
      }
      lines={q.lines}
      currency={q.currency}
      useSections={q.useSections}
      footerRows={[["Payment terms", q.paymentTerms], ["Delivery period", q.deliveryPeriod]]}
      terms={q.terms}
      notes={q.notes}
      signedBy={q.salespersonName}
      onBack={() => go(`crm/quotations/${q.id}`)}
    />
  );
}
