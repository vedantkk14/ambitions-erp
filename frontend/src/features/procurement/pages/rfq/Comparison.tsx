import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../../../components/ui/button";
import { DataState } from "../../../../components/ui/async-state";
import { formatStockQty } from "../../../inventory/components";
import { ReasonDialog } from "../../components/Dialogs";
import { Banner } from "../../components/Field";
import { StatusChip } from "../../components/StatusChip";
import { useIsMobile } from "../../hooks/use-media";
import type { Currency } from "../../lib/calc";
import { formatDate, formatMoney } from "../../lib/format";
import { usePrMutation } from "../requisitions/shared";
import { rfqApi, type Compare, type Offer, type Rfq, type Selection } from "./api";
import { rfqKey } from "./shared";
import { t } from "./i18n";

type Line = Compare["lines"][number];
/** `{line: {supplier entry: quantity}}`; a line absent here keeps what is saved. */
type Draft = Record<number, Record<number, string>>;

const original = (o: Offer) => `${formatMoney(o.unit_price, o.currency as Currency)} / ${o.quoted_uom}`;
const needsReason = (o: Offer | undefined) => !!o && (!o.lowest || o.late_by_days > 0);

export function Comparison({ rfq }: { rfq: Rfq }) {
  const isMobile = useIsMobile();
  const query = useQuery({ queryKey: [...rfqKey, "compare", rfq.number, rfq.version], queryFn: () => rfqApi.compare(rfq.number) });
  const [inOriginal, setOriginal] = useState(false);
  const [hideLate, setHideLate] = useState(false);
  const [totals, setTotals] = useState(true);
  const [draft, setDraft] = useState<Draft>({});
  const [split, setSplit] = useState<number[]>([]);
  const [asking, setAsking] = useState<"selection" | "recommended" | null>(null);
  const canSelect = rfq.actions.includes("select");
  const select = usePrMutation((rows: Selection[]) => rfqApi.select(rfq.number, rfq.version, rows));
  const accept = usePrMutation((reason: string) => rfqApi.selectRecommended(rfq.number, rfq.version, reason));
  const failed = select.error ?? accept.error;

  if (query.isPending) return <div className="skeleton h-40" />;
  if (query.isError) return <DataState error onRetry={() => query.refetch()} />;
  const data = query.data;
  if (!data.lines.some((l) => l.offers.length)) return <p className="py-6 text-center text-sm text-muted-foreground">{t("rfq.noQuotes")}</p>;

  const names = Object.fromEntries(data.suppliers.map((s) => [s.rfq_supplier, s.name]));
  const picksFor = (line: Line): Record<number, string> =>
    draft[line.rfq_line] ?? Object.fromEntries(line.selections.map((s) => [s.rfq_supplier, String(s.qty)]));
  const offerOf = (line: Line, id: number) => line.offers.find((o) => o.rfq_supplier === id);
  const rows = (reason: string): Selection[] =>
    data.lines.filter((l) => draft[l.rfq_line]).flatMap((l) =>
      Object.entries(draft[l.rfq_line]).filter(([, qty]) => Number(qty) > 0).map(([id, qty]) => ({
        rfq_line: l.rfq_line, rfq_supplier: Number(id), qty: Number(qty),
        reason: needsReason(offerOf(l, Number(id))) ? reason : "",
      })));
  const draftNeedsReason = data.lines.some((l) => Object.keys(draft[l.rfq_line] ?? {}).some((id) => needsReason(offerOf(l, Number(id)))));
  const recommendedNeedsReason = data.lines.some((l) => needsReason(l.offers.find((o) => o.recommended)));
  const done = () => { setDraft({}); setSplit([]); };
  const save = (reason: string) => select.mutateAsync(rows(reason)).then(done).catch(() => undefined);
  const acceptAll = (reason: string) => accept.mutateAsync(reason).then(done).catch(() => undefined);

  const picker = (line: Line, offer: Offer) => {
    if (!canSelect || !offer.eligible) return null;
    const picks = picksFor(line);
    if (split.includes(line.rfq_line)) {
      return <input type="number" step="any" min="0" className="proc-input mt-1" aria-label={t("rfq.splitQty", { supplier: names[offer.rfq_supplier] })}
        value={picks[offer.rfq_supplier] ?? ""} onChange={(e) => setDraft({ ...draft, [line.rfq_line]: { ...picks, [offer.rfq_supplier]: e.target.value } })} />;
    }
    return (
      <label className="mt-1 flex items-center gap-2 text-[11px]">
        <input type="radio" name={`line-${line.rfq_line}`} aria-label={t("rfq.pick", { supplier: names[offer.rfq_supplier], item: line.sku })}
          checked={Number(picks[offer.rfq_supplier]) === line.qty} onChange={() => setDraft({ ...draft, [line.rfq_line]: { [offer.rfq_supplier]: String(line.qty) } })} />
        {t("rfq.choose")}
      </label>
    );
  };

  const cell = (line: Line, offer: Offer | undefined) => {
    if (!offer) return <span className="text-muted-foreground">{t("rfq.notQuoted")}</span>;
    if (!offer.can_supply) return <span className="text-muted-foreground">{t("rfq.cannotSupply")}</span>;
    const chosen = line.selections.find((s) => s.rfq_supplier === offer.rfq_supplier);
    const aed = `${formatMoney(offer.price_aed)} / ${line.uom}`;
    return (
      <div className={offer.eligible ? undefined : "opacity-50"}>
        <p className="text-[14px] font-semibold tabular-nums" title={inOriginal ? aed : original(offer)}>{inOriginal ? original(offer) : aed}</p>
        <p className="text-[11px] tabular-nums">{formatMoney(offer.total_aed)} · {formatDate(offer.expected_delivery)}</p>
        <p className="mt-1 flex flex-wrap gap-1">
          <StatusChip status="delivery" tone={offer.late_by_days ? "danger" : "success"} label={offer.late_by_days ? t("rfq.late", { n: offer.late_by_days }) : t("rfq.onTime")} />
          {offer.recommended && <StatusChip status="recommended" tone="accent" label={t("rfq.recommended")} />}
          {offer.lowest && <StatusChip status="lowest" tone="info" label={t("rfq.lowest")} />}
          {offer.fastest && <StatusChip status="fastest" tone="info" label={t("rfq.fastest")} />}
          {!offer.eligible && <StatusChip status="excluded" tone="neutral" label={t("rfq.excluded")} />}
        </p>
        {chosen && <p className="mt-1 text-[11px] font-medium">✓ {t("rfq.selected")} {formatStockQty(chosen.qty, line.uom)}{chosen.reason && ` · ${chosen.reason}`}</p>}
        {picker(line, offer)}
      </div>
    );
  };
  const visible = (o: Offer) => !hideLate || !o.late_by_days;
  const heading = (line: Line) => (
    <>
      <b className="font-medium">{line.sku}</b>
      <span className="block text-[11px] font-normal text-muted-foreground">{formatStockQty(line.qty, line.uom)} · {t("rfq.requiredBy")} {formatDate(line.required_by)}</span>
      {canSelect && (
        <label className="mt-1 flex items-center gap-2 text-[11px] font-normal">
          <input type="checkbox" className="proc-check" checked={split.includes(line.rfq_line)}
            onChange={(e) => setSplit((s) => e.target.checked ? [...s, line.rfq_line] : s.filter((x) => x !== line.rfq_line))} />
          {t("rfq.split")}
        </label>
      )}
    </>
  );
  const toggle = (label: string, on: boolean, change: (v: boolean) => void) => (
    <label className="flex items-center gap-2 text-[12px]"><input type="checkbox" className="proc-check" checked={on} onChange={(e) => change(e.target.checked)} />{label}</label>
  );

  return (
    <div className="space-y-3">
      {failed && <Banner tone="danger">{failed.message}</Banner>}
      <div className="flex flex-wrap items-center gap-4">
        {toggle(t("rfq.original"), inOriginal, setOriginal)}
        {toggle(t("rfq.hideLate"), hideLate, setHideLate)}
        {toggle(t("rfq.totals"), totals, setTotals)}
        {canSelect && (
          <span className="ms-auto flex gap-2">
            <Button size="sm" variant="outline" disabled={accept.isPending} onClick={() => recommendedNeedsReason ? setAsking("recommended") : void acceptAll("")}>{t("rfq.acceptAll")}</Button>
            <Button size="sm" disabled={!Object.keys(draft).length || select.isPending} onClick={() => draftNeedsReason ? setAsking("selection") : void save("")}>{t("rfq.saveSelection")}</Button>
          </span>
        )}
      </div>

      {isMobile ? data.lines.map((line) => (
        <section key={line.rfq_line} className="rounded-2xl border p-3">
          {heading(line)}
          <ul className="mt-2 space-y-2">
            {line.offers.filter(visible).sort((a, b) => Number(b.recommended) - Number(a.recommended) || (a.price_aed ?? Infinity) - (b.price_aed ?? Infinity)).map((o) => (
              <li key={o.rfq_supplier} className="rounded-xl border p-3">
                <p className="text-[12px] text-muted-foreground">{names[o.rfq_supplier]}</p>
                {cell(line, o)}
              </li>
            ))}
          </ul>
        </section>
      )) : (
        <div className="proc-line-table overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr><th scope="col" className="text-start">{t("rfq.item")}</th>{data.suppliers.map((s) => <th key={s.rfq_supplier} scope="col" className="min-w-52 text-start">{s.name}</th>)}</tr>
            </thead>
            <tbody>
              {data.lines.map((line) => (
                <tr key={line.rfq_line}>
                  <th scope="row" className="min-w-44 text-start align-top">{heading(line)}</th>
                  {data.suppliers.map((s) => {
                    const offer = offerOf(line, s.rfq_supplier);
                    return <td key={s.rfq_supplier} className="align-top" style={offer?.recommended ? { background: "hsl(var(--muted))" } : undefined}>{offer && !visible(offer) ? "—" : cell(line, offer)}</td>;
                  })}
                </tr>
              ))}
              {totals && (
                <tr>
                  <th scope="row" className="text-start">{t("rfq.totalRow")}</th>
                  {data.suppliers.map((s) => <td key={s.rfq_supplier} className="tabular-nums"><b>{formatMoney(s.total_aed)}</b> · {t("rfq.linesQuoted", { n: s.lines_quoted })}</td>)}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <ReasonDialog open={asking !== null} onOpenChange={(o) => !o && setAsking(null)} title={t("rfq.reasonTitle")} label={t("rfq.reasonLabel")} confirmLabel={t("rfq.confirm")}
        onConfirm={async (reason) => { await (asking === "recommended" ? acceptAll(reason) : save(reason)); setAsking(null); }} />
    </div>
  );
}
