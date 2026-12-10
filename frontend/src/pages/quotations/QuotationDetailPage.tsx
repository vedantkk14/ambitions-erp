import { useState } from "react";
import { ClassificationRows } from "../../components/masters/SalesClassification";
import { GeographyRows } from "../../components/masters/QuoteGeography";
import * as Tabs from "@radix-ui/react-tabs";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ArrowLeft,
  Check,
  CircleDot,
  Copy,
  Ellipsis,
  FilePen,
  FileText,
  GitBranch,
  Printer,
  Send,
  ShoppingCart,
  ThumbsDown,
  ThumbsUp,
  Trophy,
  X,
} from "lucide-react";
import { Button } from "../../components/ui/button";
import { CardSkeleton, DataState } from "../../components/ui/async-state";
import { toast } from "../../components/ui/toast";
import { useQuotation, useQuotationAction, useQuotationLookups, useQuotationRevisions } from "../../hooks/useQuotations";
import { ApiError } from "../../api/quotations";
import { quotationActions, useSession } from "../../lib/permissions";
import { go } from "../../lib/route";
import { dateTime, dubaiToday, longDate, money } from "../../lib/formatters";
import { amountInWords, approvalCheck, quoteTotals } from "../../lib/quotationMath";
import { cn } from "../../lib/utils";
import type { LostReason, Quotation, ServerQuotationAction } from "../../types/quotation";
import { Banner, LinesReadOnly, LostDialog, NoteDialog, QuotationStatusBadge, Truncate } from "./shared";

const base = "crm/quotations";

export function QuotationDetailPage({ id }: { id: string }) {
  const quote = useQuotation(id);
  const lookups = useQuotationLookups();
  if (quote.isPending)
    return (
      <div className="space-y-5">
        <CardSkeleton className="!min-h-[140px]" />
        <CardSkeleton className="!min-h-[360px]" />
      </div>
    );
  if (quote.isError)
    return (
      <div className="dashboard-card">
        {quote.error instanceof ApiError && quote.error.status === 404 ? (
          <>
            <DataState title="This quotation doesn't exist or was removed." />
            <div className="-mt-6 flex justify-center pb-4">
              <Button variant="outline" className="h-11" onClick={() => go(base)}>Back to quotations</Button>
            </div>
          </>
        ) : (
          <DataState error onRetry={() => quote.refetch()} />
        )}
      </div>
    );
  return <QuotationDetail quote={quote.data} customers={lookups.data?.customers} />;
}

function QuotationDetail({
  quote,
  customers,
}: {
  quote: Quotation;
  customers?: NonNullable<ReturnType<typeof useQuotationLookups>["data"]>["customers"];
}) {
  const session = useSession();
  const action = useQuotationAction();
  const [dialog, setDialog] = useState<"lost" | "reject" | null>(null);
  const actions = quotationActions(quote, session.user, dubaiToday());
  const totals = quoteTotals(quote.lines);
  const customer = customers?.find((c) => c.id === quote.customerId);
  const contact = customer?.contacts.find((c) => c.id === quote.contactId);
  const ownPending = quote.status === "pending_approval" && quote.createdBy === session.user.id && session.can("quotation.approve");

  const run = (name: ServerQuotationAction, extra: { reason?: LostReason; note?: string } = {}) =>
    action.mutate(
      { id: quote.id, action: name, user: session.user, ...extra },
      {
        onSuccess: (result) => {
          setDialog(null);
          if (name === "revise") {
            toast({ title: `Rev ${result.revision} created`, description: "The previous revision is now read-only." });
            go(`${base}/${result.id}/edit`);
          } else if (name === "duplicate") {
            toast({ title: "Quotation duplicated", description: `${result.number} is a new draft.` });
            go(`${base}/${result.id}/edit`);
          } else {
            const labels: Partial<Record<ServerQuotationAction, string>> = {
              submit: result.status === "approved" ? "Submitted and approved automatically" : "Submitted for approval",
              approve: "Quotation approved", reject: "Returned to draft", send: "Marked as sent", won: "Marked as won", lost: "Marked as lost",
            };
            toast({ title: labels[name] ?? "Updated", description: `${result.number} · Rev ${result.revision}` });
          }
        },
        onError: (error) => toast({ title: "That didn't work", description: error.message, tone: "error" }),
      },
    );
  const busy = action.isPending;
  const primary: { key: string; label: string; icon: typeof Check; onClick: () => void; variant?: "outline" }[] = [];
  if (actions.has("edit")) primary.push({ key: "edit", label: "Edit", icon: FilePen, onClick: () => go(`${base}/${quote.id}/edit`) });
  if (actions.has("submit")) primary.push({ key: "submit", label: approvalCheck(quote.lines).required ? "Submit for approval" : "Submit", icon: Send, onClick: () => run("submit") });
  if (actions.has("approve")) primary.push({ key: "approve", label: "Approve", icon: ThumbsUp, onClick: () => run("approve") });
  if (actions.has("reject")) primary.push({ key: "reject", label: "Reject", icon: ThumbsDown, variant: "outline", onClick: () => setDialog("reject") });
  if (actions.has("send")) primary.push({ key: "send", label: "Mark as sent", icon: Send, onClick: () => run("send") });
  if (actions.has("won")) primary.push({ key: "won", label: "Mark won", icon: Trophy, onClick: () => run("won") });
  if (actions.has("lost")) primary.push({ key: "lost", label: "Mark lost", icon: X, variant: "outline", onClick: () => setDialog("lost") });
  if (actions.has("convert")) primary.push({ key: "convert", label: "Convert to Sales Order", icon: ShoppingCart, variant: primary.length ? "outline" : undefined, onClick: () => go(`crm/orders/new?quote=${quote.id}`) });
  if (actions.has("revise")) primary.push({ key: "revise", label: "Revise", icon: GitBranch, variant: "outline", onClick: () => run("revise") });

  return (
    <div className="space-y-5">
      <section className="dashboard-card" aria-labelledby="quote-title">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="flex min-w-0 items-start gap-3">
            <Button variant="ghost" size="icon" aria-label="Back to quotations" onClick={() => go(base)}>
              <ArrowLeft size={18} />
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="quote-title" className="text-xl font-semibold tracking-tight">{quote.number}</h2>
                <span className="q-rev !ml-0">Rev {quote.revision}</span>
                <QuotationStatusBadge status={quote.status} />
              </div>
              <Truncate text={quote.customerName} className="mt-1 max-w-[min(520px,70vw)] text-sm font-medium" />
              <Truncate text={quote.projectName} className="mt-0.5 max-w-[min(520px,70vw)] text-xs text-muted-foreground" />
            </div>
          </div>
          <div className="min-w-0 text-left sm:text-right">
            <p className="text-xs text-muted-foreground">Grand total</p>
            <p className="q-amount text-2xl font-semibold tracking-tight">{money(totals.total, quote.currency)}</p>
            <p className="text-[11px] text-muted-foreground">Valid until {longDate(quote.validUntil)}</p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          {primary.map((item, index) => (
            <Button key={item.key} className="h-11" variant={item.variant ?? (index === 0 ? "default" : "outline")} disabled={busy} onClick={item.onClick}>
              <item.icon size={15} />
              {item.label}
            </Button>
          ))}
          <Button variant="outline" className="h-11" onClick={() => go(`${base}/${quote.id}/print`)}>
            <Printer size={15} />
            Print / PDF
          </Button>
          {actions.has("duplicate") && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <Button variant="ghost" size="icon" aria-label="More actions" disabled={busy}>
                  <Ellipsis size={17} />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" className="dropdown-content">
                  <DropdownMenu.Item className="dropdown-item" onSelect={() => run("duplicate")}>
                    <Copy size={14} /> Duplicate as new quotation
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
        </div>
      </section>

      {quote.supersededBy && (
        <Banner title={`Rev ${quote.revision} is read-only.`} action={<Button size="sm" variant="outline" onClick={() => go(`${base}/${quote.supersededBy}`)}>Open latest</Button>}>
          A newer revision replaced this one.
        </Banner>
      )}
      {quote.status === "expired" && !quote.supersededBy && (
        <Banner tone="warning" title="This quotation has expired.">
          It can't be converted to a sales order. {actions.has("revise") ? "Revise it to issue a new revision with fresh dates." : "Ask a sales user to revise it."}
        </Banner>
      )}
      {ownPending && (
        <Banner title="You created this quotation, so you can't approve it.">Another manager or director needs to approve it.</Banner>
      )}
      {quote.status === "pending_approval" && (
        <Banner title="Waiting for approval">{approvalCheck(quote.lines).reasons.join(" ")}</Banner>
      )}
      {quote.salesOrderRef && (
        <Banner title={`Converted to sales order ${quote.salesOrderRef}.`} action={<Button size="sm" variant="outline" onClick={() => go(quote.salesOrderId ? `crm/orders/${quote.salesOrderId}` : "crm/orders")}>Open order</Button>} />
      )}
      {quote.lostReason && (
        <Banner tone="warning" title={`Lost · ${quote.lostReason.reason}`}>{quote.lostReason.note || "No note added."}</Banner>
      )}
      {customer && customer.status !== "active" && (
        <Banner tone="warning" title={`${customer.name} is ${customer.status === "blocked" ? "blocked" : "on hold"}.`}>Submitting quotations for this customer is blocked.</Banner>
      )}

      <Tabs.Root defaultValue="details">
        <Tabs.List className="q-tabs w-fit max-w-full" aria-label="Quotation sections">
          <Tabs.Trigger value="details">Details</Tabs.Trigger>
          <Tabs.Trigger value="revisions">Revisions</Tabs.Trigger>
          <Tabs.Trigger value="activity">Activity</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="details" className="mt-5 space-y-5 outline-none">
          <section className="dashboard-card" aria-labelledby="quote-info-title">
            <h2 id="quote-info-title" className="mb-2 text-sm font-semibold">Quotation details</h2>
            <div className="q-detail-grid">
              <dl className="details-list">
                <div><dt>Customer</dt><dd>{quote.customerName}</dd></div>
                <div><dt>Contact</dt><dd>{contact ? `${contact.name} · ${contact.phone}` : "—"}</dd></div>
                <div><dt>TRN</dt><dd>{customer ? customer.trn ?? <span className="text-accent">Not on file</span> : "—"}</dd></div>
                <div><dt>Project</dt><dd>{quote.projectName || "—"}</dd></div>
                <div><dt>Site location</dt><dd>{quote.siteLocation || "—"}</dd></div>
                <GeographyRows value={quote} />
                <ClassificationRows value={quote} />
                <div><dt>Enquiry</dt><dd>{quote.enquiryId ? <a className="underline" href={`#crm/client-enquiries/${quote.enquiryId}/edit`}>{quote.enquiryRef}</a> : quote.enquiryRef || "—"}</dd></div>
                <div><dt>Salesperson</dt><dd>{quote.salespersonName}</dd></div>
              </dl>
              <dl className="details-list">
                <div><dt>Quote date</dt><dd>{longDate(quote.date)}</dd></div>
                <div><dt>Valid until</dt><dd>{longDate(quote.validUntil)}</dd></div>
                <div><dt>Currency</dt><dd>{quote.currency}{quote.currency !== "AED" && ` · 1 ${quote.currency} = AED ${quote.exchangeRate}`}</dd></div>
                <div><dt>Price basis</dt><dd>{quote.priceBasis}</dd></div>
                <div><dt>Payment terms</dt><dd>{quote.paymentTerms || "—"}</dd></div>
                <div><dt>Delivery period</dt><dd>{quote.deliveryPeriod || "—"}</dd></div>
                <div><dt>Created by</dt><dd>{quote.createdByName}</dd></div>
              </dl>
            </div>
          </section>
          <section className="dashboard-card !p-0 overflow-hidden" aria-labelledby="quote-lines-title">
            <div className="orders-heading">
              <div className="card-heading">
                <div>
                  <span className="card-icon"><FileText size={14} /></span>
                  <h2 id="quote-lines-title">Line items</h2>
                  <span className="count-chip">{quote.lines.length}</span>
                </div>
              </div>
            </div>
            <LinesReadOnly lines={quote.lines} currency={quote.currency} useSections={quote.useSections} />
            <div className="grid gap-5 border-t border-border p-6 lg:grid-cols-[minmax(0,1fr)_320px]">
              <p className="text-xs leading-relaxed text-muted-foreground lg:self-end">{amountInWords(totals.total, quote.currency)}</p>
              <dl className="totals-list">
                <div><dt>Subtotal</dt><dd>{money(totals.gross, quote.currency)}</dd></div>
                <div><dt>Discount</dt><dd>− {money(totals.discount, quote.currency)}</dd></div>
                <div><dt>VAT</dt><dd>{money(totals.vat, quote.currency)}</dd></div>
                <div className="border-t border-border !pt-3"><dt className="!text-foreground font-semibold">Grand total</dt><dd className="text-lg !font-semibold">{money(totals.total, quote.currency)}</dd></div>
                {session.can("quotation.view_cost") && (
                  <div><dt>Internal margin</dt><dd>{totals.marginPct === null ? "—" : `${totals.marginPct.toFixed(1)}% · ${money(totals.margin, quote.currency)}`}</dd></div>
                )}
              </dl>
            </div>
          </section>
          <section className="dashboard-card space-y-4" aria-labelledby="quote-terms-title">
            <h2 id="quote-terms-title" className="text-sm font-semibold">Terms & notes</h2>
            <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{quote.terms || "No terms added."}</p>
            {quote.notes && <p className="whitespace-pre-line rounded-2xl bg-muted/60 p-4 text-sm">{quote.notes}</p>}
            {quote.attachments.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {quote.attachments.map((file) => (
                  <li key={file.id} className="rounded-full border border-border px-3 py-1.5 text-xs">{file.name}</li>
                ))}
              </ul>
            )}
          </section>
        </Tabs.Content>
        <Tabs.Content value="revisions" className="mt-5 outline-none">
          <RevisionsPanel quote={quote} />
        </Tabs.Content>
        <Tabs.Content value="activity" className="mt-5 outline-none">
          <section className="dashboard-card" aria-label="Activity">
            <ol className="q-timeline">
              {[...quote.activity].reverse().map((entry) => (
                <li key={entry.id}>
                  <span className="list-icon !h-10 !w-10 shrink-0"><CircleDot size={15} /></span>
                  <div className="min-w-0 pt-1">
                    <p className="text-sm font-medium">{entry.action}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{entry.userName} · {dateTime(entry.at)}</p>
                    {entry.note && <p className="mt-2 rounded-xl bg-muted/60 px-3 py-2 text-xs">{entry.note}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </Tabs.Content>
      </Tabs.Root>

      <LostDialog
        open={dialog === "lost"}
        onOpenChange={(open) => !open && setDialog(null)}
        pending={busy}
        onConfirm={(reason, note) => run("lost", { reason, note })}
      />
      <NoteDialog
        open={dialog === "reject"}
        onOpenChange={(open) => !open && setDialog(null)}
        title="Reject quotation"
        description="It goes back to draft so the salesperson can change it."
        confirmLabel="Reject and return to draft"
        pending={busy}
        onConfirm={(note) => run("reject", { note })}
      />
    </div>
  );
}

function RevisionsPanel({ quote }: { quote: Quotation }) {
  const revisions = useQuotationRevisions(quote.number);
  if (revisions.isPending) return <CardSkeleton />;
  if (revisions.isError)
    return (
      <div className="dashboard-card">
        <DataState error onRetry={() => revisions.refetch()} />
      </div>
    );
  return (
    <section className="dashboard-card" aria-label="Revisions">
      {revisions.data.length === 1 && <p className="mb-2 text-sm text-muted-foreground">This is the first revision.</p>}
      {[...revisions.data].reverse().map((rev) => {
        const previous = revisions.data.find((r) => r.revision === rev.revision - 1);
        const diff = previous ? rev.grandTotal - previous.grandTotal : null;
        return (
          <button
            key={rev.id}
            type="button"
            className={cn("list-item px-2", rev.id === quote.id && "bg-muted/50")}
            onClick={() => go(`${base}/${rev.id}`)}
            aria-current={rev.id === quote.id ? "page" : undefined}
          >
            <span className="list-icon text-xs font-semibold">R{rev.revision}</span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                Rev {rev.revision}
                {rev.isCurrent && <span className="q-rev !ml-0">Current</span>}
                <QuotationStatusBadge status={rev.status} />
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">{longDate(rev.date)} · {rev.createdByName}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-sm font-semibold tabular-nums">{money(rev.grandTotal, rev.currency)}</span>
              {diff !== null && (
                <span className={cn("block text-[11px] tabular-nums", diff > 0 ? "text-positive" : diff < 0 ? "text-accent" : "text-muted-foreground")}>
                  {diff === 0 ? "No change" : `${diff > 0 ? "+" : "−"}${money(Math.abs(diff), rev.currency)} vs Rev ${rev.revision - 1}`}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </section>
  );
}
