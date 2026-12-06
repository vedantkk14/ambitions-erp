import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Combobox, useDebounced } from "./Combobox";
import { StatusChip } from "./StatusChip";
import { useSupplier, useSupplierSearch } from "../hooks/queries";
import { t } from "../i18n";
import type { Supplier } from "../types";

/**
 * Supplier search. Blacklisted suppliers are excluded server-side; On hold and
 * expired/expiring documents are flagged in the list and under the field.
 * `suggestedIds` (e.g. mapped suppliers for an item) float to the top with a badge.
 */
export function SupplierPicker({ value, onChange, id, disabled, suggestedIds = [], ...aria }: {
  value?: string;
  onChange: (id: string, supplier: Supplier | null) => void;
  id?: string;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  suggestedIds?: string[];
}) {
  const [search, setSearch] = useState("");
  const q = useDebounced(search);
  const list = useSupplierSearch(q);
  const selected = useSupplier(value || undefined);
  const options = [...(list.data?.results ?? [])].sort((a, b) => Number(suggestedIds.includes(b.id)) - Number(suggestedIds.includes(a.id)));
  const s = selected.data;
  return (
    <div>
      <Combobox<Supplier>
        id={id}
        value={s ?? null}
        display={(x) => `${x.code} · ${x.name}`}
        onSelect={(x) => onChange(x.id, x)}
        onClear={() => onChange("", null)}
        search={search}
        onSearch={setSearch}
        options={options}
        loading={list.isFetching}
        getKey={(x) => x.id}
        placeholder={t("picker.supplier")}
        invalid={aria["aria-invalid"]}
        disabled={disabled}
        describedBy={aria["aria-describedby"]}
        renderOption={(x) => (
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate"><span className="font-medium">{x.code}</span> {x.name}</p>
              <p className="text-[11px] text-muted-foreground">{x.country} · {x.currency} · {x.paymentTerms} · {t("supplier.leadDays", { n: x.leadTimeDays })}</p>
            </div>
            <div className="flex shrink-0 gap-1">
              {suggestedIds.includes(x.id) && <StatusChip status="Mapped" tone="accent" label={t("picker.mapped")} />}
              {x.status === "On hold" && <StatusChip status="On hold" label={t("status.onHold")} />}
              {x.docAlert && <StatusChip status={x.docAlert === "expired" ? "Expired" : "Expiring"} label={t(x.docAlert === "expired" ? "supplier.docsExpired" : "supplier.docsExpiring")} />}
            </div>
          </div>
        )}
      />
      {s && (s.status === "On hold" || s.docAlert) && (
        <p className="proc-warning-line" role="status">
          <AlertTriangle size={13} aria-hidden="true" />
          {s.status === "On hold" ? t("picker.onHoldWarn", { reason: s.statusReason }) : t(s.docAlert === "expired" ? "picker.docsExpiredWarn" : "picker.docsExpiringWarn")}
        </p>
      )}
    </div>
  );
}
