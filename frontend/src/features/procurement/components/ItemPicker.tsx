import { useState } from "react";
import { Combobox, useDebounced } from "./Combobox";
import { useItem, useItemSearch } from "../hooks/queries";
import { formatQty } from "../lib/format";
import { t } from "../i18n";
import type { Item } from "../types";

/** Search items by code / name / spec; shows on hand, available and on order in the base UOM. */
export function ItemPicker({ value, onChange, id, disabled, ...aria }: {
  value?: string;
  onChange: (id: string, item: Item | null) => void;
  id?: string;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [search, setSearch] = useState("");
  const q = useDebounced(search);
  const list = useItemSearch(q);
  const selected = useItem(value || undefined);
  return (
    <div>
      <Combobox<Item>
        id={id}
        value={selected.data ?? null}
        display={(i) => `${i.code} · ${i.name}`}
        onSelect={(i) => onChange(i.id, i)}
        onClear={() => onChange("", null)}
        search={search}
        onSearch={setSearch}
        options={list.data?.results ?? []}
        loading={list.isFetching}
        getKey={(i) => i.id}
        placeholder={t("picker.item")}
        invalid={aria["aria-invalid"]}
        disabled={disabled}
        describedBy={aria["aria-describedby"]}
        renderOption={(i) => <ItemOption item={i} />}
      />
      {selected.data && <StockLine item={selected.data} />}
    </div>
  );
}

function ItemOption({ item }: { item: Item }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <span className="font-medium">{item.code}</span>
        <span className="truncate">{item.name}</span>
      </div>
      <p className="truncate text-[11px] text-muted-foreground">{item.spec}</p>
      <StockLine item={item} compact />
    </div>
  );
}

export function StockLine({ item, compact }: { item: Item; compact?: boolean }) {
  return (
    <p className={compact ? "proc-stock-line is-compact" : "proc-stock-line"}>
      <span>{t("stock.onHand")} <b>{formatQty(item.onHand, item.baseUom)}</b></span>
      <span>{t("stock.available")} <b className={item.available <= item.minStock ? "text-[#ae633e]" : undefined}>{formatQty(item.available, item.baseUom)}</b></span>
      <span>{t("stock.onOrder")} <b>{formatQty(item.onOrder, item.baseUom)}</b></span>
    </p>
  );
}
