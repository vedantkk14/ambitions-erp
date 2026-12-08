import { useQuery } from "@tanstack/react-query";
import { StatusChip, type Tone } from "../../components/StatusChip";
import { rfqApi, type EntryStatus, type RfqStatus, type SupplierOption } from "./api";
import { t } from "./i18n";

export const rfqKey = ["purchase", "rfqs"] as const;
export const useRfq = (number: string) => useQuery({ queryKey: [...rfqKey, "detail", number], queryFn: () => rfqApi.get(number) });

export const RFQ_STATUSES: RfqStatus[] = ["DRAFT", "SENT", "PARTLY_RECEIVED", "ALL_RECEIVED", "EVALUATED", "CLOSED", "CANCELLED"];
const RFQ_TONE: Record<RfqStatus, Tone> = { DRAFT: "neutral", SENT: "info", PARTLY_RECEIVED: "warning", ALL_RECEIVED: "accent", EVALUATED: "success", CLOSED: "neutral", CANCELLED: "neutral" };
const ENTRY_TONE: Record<EntryStatus, Tone> = { PENDING: "neutral", SENT: "info", RECEIVED: "success", NO_RESPONSE: "warning", EXPIRED: "danger", DECLINED: "neutral" };
export const statusText = (s: RfqStatus) => t(`rfq.status.${s}`);
export const RfqChip = ({ status }: { status: RfqStatus }) => <StatusChip status={status} label={statusText(status)} tone={RFQ_TONE[status]} />;
export const EntryChip = ({ status }: { status: EntryStatus }) => <StatusChip status={status} label={t(`rfq.entry.${status}`)} tone={ENTRY_TONE[status]} />;

/** Suggested suppliers first (preferred on top); used by the wizard and "send to more". */
export function SupplierChecklist({ itemRefs, picked, onChange, exclude = [] }: { itemRefs: string[]; picked: number[]; onChange: (ids: number[]) => void; exclude?: string[] }) {
  const query = useQuery({ queryKey: [...rfqKey, "suppliers", itemRefs], queryFn: () => rfqApi.suppliers(itemRefs) });
  if (!query.data) return <div className="skeleton h-24" />;
  return (
    <ul className="inv-stockcard px-5 py-2">
      {query.data.filter((s) => !exclude.includes(s.code)).map((s: SupplierOption) => (
        <li key={s.id} className="items-center">
          <label className="flex min-w-0 flex-1 items-center gap-3">
            <input type="checkbox" className="proc-check" aria-label={t("rfq.select", { name: s.name })} checked={picked.includes(s.id)}
              onChange={(e) => onChange(e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id))} />
            <span className="min-w-0">
              <span className="font-medium">{s.name}</span>
              <span className="block text-[11px] text-muted-foreground">{s.country} · {s.currency} · {t("rfq.leadDays", { n: s.lead_time_days })} · {s.items.length ? s.items.join(", ") : t("rfq.noMapping")}</span>
            </span>
          </label>
          <span className="flex gap-1">
            {s.preferred && <StatusChip status="preferred" tone="accent" label={t("rfq.preferred")} />}
            {s.on_hold && <StatusChip status="hold" tone="warning" label={t("rfq.onHold")} />}
          </span>
        </li>
      ))}
    </ul>
  );
}
