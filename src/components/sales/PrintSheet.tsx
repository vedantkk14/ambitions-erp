import { useEffect, type ReactNode } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "../ui/button";
import { money, quantity } from "../../lib/formatters";
import { amountInWords, lineTotals, quoteTotals, sectionSubtotals, toMinor } from "../../lib/salesMath";
import type { Currency, QuotationLine } from "../../types/quotation";

/** Clean A4 layout for printing or saving a sales document as PDF. */
export function PrintSheet({
  title,
  number,
  meta,
  billTo,
  project,
  lines,
  currency,
  useSections,
  footerRows,
  terms,
  notes,
  signedBy,
  onBack,
}: {
  title: string;
  number: string;
  meta: [string, string][];
  billTo: ReactNode;
  project: ReactNode;
  lines: QuotationLine[];
  currency: Currency;
  useSections: boolean;
  footerRows: [string, string][];
  terms?: string;
  notes?: string;
  signedBy: string;
  onBack: () => void;
}) {
  useEffect(() => {
    document.body.classList.add("printing-quote");
    return () => document.body.classList.remove("printing-quote");
  }, []);
  const totals = quoteTotals(lines);
  const groups = useSections ? sectionSubtotals(lines) : [{ section: "", lines, net: 0 }];
  let row = 0;
  return (
    <div className="space-y-5">
      <div className="q-no-print flex flex-wrap items-center justify-between gap-3">
        <Button variant="outline" className="h-11" onClick={onBack}>
          <ArrowLeft size={15} /> Back
        </Button>
        <Button className="h-11" onClick={() => window.print()}>
          <Printer size={15} /> Print or save as PDF
        </Button>
      </div>
      <div className="quote-sheet-wrap">
        <article className="quote-sheet" aria-label={`${title} ${number} print preview`}>
          <header className="quote-letterhead">
            <div>
              <p className="quote-wordmark">AMBITIONS</p>
              <p className="mt-1 text-[8.5pt]">Ambitions Metal Products LLC</p>
              <p className="text-[8pt] text-[#5b665e]">Dubai Investment Park, Dubai, UAE · TRN 100000000000003</p>
            </div>
            <div className="text-right">
              <p className="text-[15pt] font-semibold tracking-wide">{title.toUpperCase()}</p>
              <p className="mt-1 font-medium">{number}</p>
              {meta.map(([label, value]) => (
                <p key={label}>{label}: {value}</p>
              ))}
            </div>
          </header>
          <section className="mt-5 grid grid-cols-2 gap-6">
            <div>{billTo}</div>
            <div>{project}</div>
          </section>
          <table className="mt-6">
            <thead>
              <tr>
                <th className="w-8">#</th>
                <th>Description</th>
                <th className="text-right">Qty</th>
                <th>UOM</th>
                <th className="text-right">Unit price</th>
                <th className="text-right">Disc.</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => [
                group.section && (
                  <tr key={`h-${group.section}`}><td colSpan={7} className="font-semibold">{group.section}</td></tr>
                ),
                ...group.lines.map((line) => {
                  row += 1;
                  return (
                    <tr key={line.id}>
                      <td>{row}</td>
                      <td>
                        <p className="font-medium">{line.description}</p>
                        {line.specification && <p className="text-[8pt] text-[#5b665e]">{line.specification}</p>}
                      </td>
                      <td className="text-right tabular-nums">{quantity(line.qty)}</td>
                      <td>{line.uom}</td>
                      <td className="text-right tabular-nums">{money(toMinor(line.unitPrice), currency)}</td>
                      <td className="text-right tabular-nums">{line.discountPct ? `${line.discountPct}%` : "—"}</td>
                      <td className="text-right tabular-nums">{money(lineTotals(line).net, currency)}</td>
                    </tr>
                  );
                }),
                group.section && (
                  <tr key={`s-${group.section}`}>
                    <td colSpan={6} className="text-right text-[#5b665e]">{group.section} subtotal</td>
                    <td className="text-right font-medium tabular-nums">{money(group.net, currency)}</td>
                  </tr>
                ),
              ])}
            </tbody>
          </table>
          <section className="mt-4 flex justify-end">
            <dl className="w-[75mm] space-y-1">
              <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{money(totals.gross, currency)}</dd></div>
              <div className="flex justify-between"><dt>Discount</dt><dd className="tabular-nums">− {money(totals.discount, currency)}</dd></div>
              <div className="flex justify-between"><dt>VAT</dt><dd className="tabular-nums">{money(totals.vat, currency)}</dd></div>
              <div className="flex justify-between border-t border-[#18211b] pt-1.5 text-[11pt] font-semibold"><dt>Grand total</dt><dd className="tabular-nums">{money(totals.total, currency)}</dd></div>
            </dl>
          </section>
          <p className="mt-3 text-[8.5pt] italic">{amountInWords(totals.total, currency)}</p>
          <section className="mt-6 grid grid-cols-2 gap-6 text-[8.5pt]">
            {footerRows.map(([label, value]) => (
              <div key={label}><p className="font-semibold">{label}</p><p>{value || "—"}</p></div>
            ))}
          </section>
          {terms && (
            <section className="mt-5 text-[8.5pt]">
              <p className="font-semibold">Terms & conditions</p>
              <p className="mt-1 whitespace-pre-line">{terms}</p>
            </section>
          )}
          {notes && (
            <section className="mt-4 text-[8.5pt]">
              <p className="font-semibold">Notes</p>
              <p className="mt-1 whitespace-pre-line">{notes}</p>
            </section>
          )}
          <footer className="mt-12 grid grid-cols-2 gap-10 text-[8.5pt]">
            <div className="border-t border-[#18211b] pt-2">For Ambitions Metal Products LLC<br />{signedBy}</div>
            <div className="border-t border-[#18211b] pt-2">Accepted by (name, signature, stamp)</div>
          </footer>
        </article>
      </div>
    </div>
  );
}

