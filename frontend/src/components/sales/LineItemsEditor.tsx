import { useEffect, useState, type ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ArrowDown, ArrowUp, Copy, Ellipsis, Plus, Trash2 } from "lucide-react";
import { Button } from "../ui/button";
import { Combobox } from "../ui/combobox";
import { MasterSelect } from "../masters/MasterSelect";
import { useMasterList } from "../../hooks/useMasters";
import { uomIdFromLegacy } from "../../masters/adapters";
import { money } from "../../lib/formatters";
import { fromAed, lineTotals } from "../../lib/salesMath";
import { cn, uid } from "../../lib/utils";
import { lineSections, type CatalogItem, type Currency, type QuotationLine } from "../../types/quotation";

export const lineFieldId = (path: string) => `qf-${path.replace(/\./g, "-")}`;

export interface LineLock {
  /** The line can't go below this quantity (e.g. already dispatched). */
  minQty?: number;
  priceLocked?: boolean;
  /** Why the line can't be deleted or have its item changed. */
  deleteLocked?: string | null;
}

/** Editable line items for quotations and sales orders: a table on large screens, cards below. */
export function LineItemsEditor<T extends QuotationLine>({
  lines,
  onLinesChange,
  createLine,
  items,
  currency,
  exchangeRate,
  useSections,
  onToggleSections,
  errors,
  clearErrors,
  onPickItem,
  renderExtra,
  lineLock,
}: {
  lines: T[];
  onLinesChange: (update: (lines: T[]) => T[]) => void;
  createLine: (section: QuotationLine["section"]) => T;
  items: CatalogItem[];
  currency: Currency;
  exchangeRate: number;
  useSections: boolean;
  onToggleSections: (on: boolean) => void;
  errors: Record<string, string>;
  clearErrors: (...paths: string[]) => void;
  onPickItem?: (line: T, item: CatalogItem) => Partial<T>;
  renderExtra?: (line: T, index: number) => ReactNode;
  lineLock?: (line: T) => LineLock;
}) {
  const [message, setMessage] = useState("");
  const [focusLine, setFocusLine] = useState<string | null>(null);
  useEffect(() => {
    if (!focusLine) return;
    document.getElementById(lineFieldId(`lines.${focusLine}.item`))?.focus();
    setFocusLine(null);
  }, [focusLine]);

  const err = (path: string) => errors[path];
  const clearLineErrors = () => clearErrors(...Object.keys(errors).filter((key) => key.startsWith("lines")));
  const setLine = (id: string, patch: Partial<T>) => {
    onLinesChange((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)));
    const index = lines.findIndex((line) => line.id === id);
    clearErrors(...Object.keys(patch).map((key) => `lines.${index}.${key}`), "grandTotal");
  };
  const addLineAfter = (id?: string) => {
    const line = createLine(useSections ? (lines.find((l) => l.id === id)?.section ?? "Supply") : null);
    onLinesChange((current) => {
      const index = id ? current.findIndex((l) => l.id === id) : current.length - 1;
      const next = [...current];
      next.splice(index + 1, 0, line);
      return next;
    });
    setMessage("");
    clearErrors("lines");
    setFocusLine(line.id);
  };
  const duplicateLine = (id: string) => {
    const source = lines.find((line) => line.id === id);
    if (!source) return;
    const copy = { ...createLine(source.section), ...source, id: uid("line") } as T;
    // A copy starts with nothing reserved, produced, dispatched or invoiced.
    for (const key of ["reserved", "produced", "dispatched", "invoiced"] as const)
      if (key in copy) (copy as Record<string, unknown>)[key] = 0;
    onLinesChange((current) => {
      const next = [...current];
      next.splice(current.findIndex((l) => l.id === id) + 1, 0, copy);
      return next;
    });
  };
  const removeLine = (line: T) => {
    const locked = lineLock?.(line).deleteLocked;
    if (locked) return setMessage(locked);
    if (lines.length === 1) return setMessage("At least one line is needed, so the last line can't be deleted.");
    setMessage("");
    clearLineErrors();
    onLinesChange((current) => current.filter((l) => l.id !== line.id));
  };
  const moveLine = (id: string, direction: -1 | 1) => {
    clearLineErrors();
    onLinesChange((current) => {
      const index = current.findIndex((line) => line.id === id);
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };
  // Only items whose item type is sellable can be quoted or ordered.
  const itemTypes = useMasterList("item-types").data;
  const materials = useMasterList("material-types").data;
  const uoms = useMasterList("uoms").data;
  const sellable = itemTypes
    ? items.filter((item) => item.itemTypeId == null || itemTypes.find((t) => t.id === item.itemTypeId)?.can_sell === true)
    : items;
  const pickItem = (line: T, item: CatalogItem) => {
    const rate = currency === "AED" ? 1 : exchangeRate;
    const uomId = item.salesUomId ?? uomIdFromLegacy(item.uom);
    setLine(line.id, {
      itemId: item.id,
      description: item.name,
      specification: item.specification,
      uomId,
      uom: String(uoms?.find((u) => u.id === uomId)?.symbol ?? item.uom),
      unitPrice: fromAed(item.unitPrice, rate),
      unitCost: fromAed(item.unitCost, rate),
      ...onPickItem?.(line, item),
    } as Partial<T>);
  };
  const materialOf = (line: T) => {
    const item = items.find((i) => i.id === line.itemId);
    return item?.materialTypeId == null ? "" : (materials?.find((m) => m.id === item.materialTypeId)?.name ?? "");
  };
  const num = (value: string) => (value === "" ? Number.NaN : Number(value));
  const show = (value: number) => (Number.isFinite(value) ? value : "");

  return (
    <section className={cn("dashboard-card", useSections && "has-sections")} aria-labelledby="qf-lines-title">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="qf-lines-title" className="text-sm font-semibold">Line items</h2>
          <p className="q-hint mt-1">Press Enter in a line to add another. Prices in {currency}.</p>
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs font-medium">
          <input type="checkbox" checked={useSections} onChange={(event) => onToggleSections(event.target.checked)} />
          Group into sections
        </label>
      </div>
      {err("lines") && <p className="q-error mb-3" role="alert">{err("lines")}</p>}
      <div className="quote-lines-head" aria-hidden="true">
        <span>#</span><span>Item *</span><span>Unit *</span><span className="text-right">Quantity *</span>
        <span className="text-right">Price ({currency})</span><span className="text-right">Discount %</span>
        <span className="text-right">VAT %</span><span className="text-right">Line total</span><span />
      </div>
      {lines.map((line, index) => {
        const p = (field: string) => `lines.${index}.${field}`;
        const total = lineTotals(line);
        const lock = lineLock?.(line) ?? {};
        return (
          <div
            key={line.id}
            className="quote-line"
            role="group"
            aria-label={`Line ${index + 1}`}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.defaultPrevented) return;
              if ((event.target as HTMLElement).tagName !== "INPUT") return;
              event.preventDefault();
              addLineAfter(line.id);
            }}
          >
            <span className="ql-no"><span className="lg:hidden">Line&nbsp;</span>{index + 1}</span>
            <div className="ql-item q-field">
              <label className="ql-label" htmlFor={lineFieldId(`lines.${line.id}.item`)}>Item</label>
              <Combobox
                id={lineFieldId(`lines.${line.id}.item`)}
                items={sellable}
                value={line.itemId}
                getKey={(item) => item.id}
                getLabel={(item) => item.name}
                getSearchText={(item) => `${item.code} ${item.name}`}
                renderItem={(item) => (
                  <>
                    <span className="font-medium">{item.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {item.code} · AED {item.unitPrice} / {String(uoms?.find((u) => u.id === item.salesUomId)?.symbol ?? item.uom)}
                      {materials?.find((m) => m.id === item.materialTypeId) ? ` · ${materials.find((m) => m.id === item.materialTypeId)?.name}` : ""}
                    </span>
                  </>
                )}
                onChange={(item) => pickItem(line, item)}
                placeholder="Search items…"
                disabled={!!lock.deleteLocked}
                invalid={!!err(p("description"))}
                describedBy={err(p("description")) ? `${lineFieldId(p("description"))}-error` : undefined}
              />
              {err(p("description")) && <p id={`${lineFieldId(p("description"))}-error`} className="q-error">{err(p("description"))}</p>}
            </div>
            <div className="ql-spec q-field">
              <label className="ql-spec-label" htmlFor={lineFieldId(p("specification"))}>Specification (printed on the quotation)</label>
              <textarea
                id={lineFieldId(p("specification"))}
                rows={1}
                className="q-input !min-h-11 text-xs"
                value={line.specification}
                placeholder="Filled in when you pick an item; you can edit it"
                onChange={(event) => setLine(line.id, { specification: event.target.value } as Partial<T>)}
              />
              {materialOf(line) && <p className="q-hint">Material: {materialOf(line)}</p>}
            </div>
            {useSections && (
              <div className="ql-section q-field">
                <label className="ql-label" htmlFor={lineFieldId(p("section"))}>Section</label>
                <select id={lineFieldId(p("section"))} className="q-input" value={line.section ?? "Supply"} onChange={(event) => setLine(line.id, { section: event.target.value as QuotationLine["section"] } as Partial<T>)}>
                  {lineSections.map((section) => <option key={section}>{section}</option>)}
                </select>
              </div>
            )}
            <div className="ql-uom q-field">
              <label className="ql-label" htmlFor={lineFieldId(p("uom"))}>UOM</label>
              <MasterSelect
                masterKey="uoms"
                id={lineFieldId(p("uom"))}
                value={line.uomId ?? (line.uom ? uomIdFromLegacy(line.uom) : null)}
                onChange={(id, record) => setLine(line.id, { uomId: id, uom: record ? String(record.symbol ?? record.code) : "" } as Partial<T>)}
                disabled={!!lock.deleteLocked}
                invalid={!!err(p("uom"))}
                describedBy={err(p("uom")) ? `${lineFieldId(p("uom"))}-error` : undefined}
                placeholder="Unit"
              />
              {err(p("uom")) && <p id={`${lineFieldId(p("uom"))}-error`} className="q-error">{err(p("uom"))}</p>}
            </div>
            <LineCell area="ql-qty" label="Qty" path={p("qty")} error={err(p("qty"))} step="0.001" min={lock.minQty ? String(lock.minQty) : "0"} value={show(line.qty)} onChange={(value) => setLine(line.id, { qty: num(value) } as Partial<T>)} />
            <LineCell area="ql-price" label="Unit price" path={p("unitPrice")} error={err(p("unitPrice"))} step="0.01" disabled={lock.priceLocked} value={show(line.unitPrice)} onChange={(value) => setLine(line.id, { unitPrice: num(value) } as Partial<T>)} />
            <LineCell area="ql-disc" label="Discount %" path={p("discountPct")} error={err(p("discountPct"))} step="0.01" max="100" disabled={lock.priceLocked} value={show(line.discountPct)} onChange={(value) => setLine(line.id, { discountPct: num(value) } as Partial<T>)} />
            <LineCell area="ql-vat" label="VAT %" path={p("vatPct")} error={err(p("vatPct"))} step="0.01" max="100" disabled={lock.priceLocked} value={show(line.vatPct)} onChange={(value) => setLine(line.id, { vatPct: num(value) } as Partial<T>)} />
            <div className="ql-total q-field">
              <span className="ql-label q-field-label">Line total</span>
              <span className="ql-total-value q-amount">{money(total.net, currency)}</span>
            </div>
            <div className="ql-actions">
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                  <Button variant="ghost" size="icon" aria-label={`Actions for line ${index + 1}`}>
                    <Ellipsis size={16} />
                  </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content align="end" className="dropdown-content">
                    <DropdownMenu.Item className="dropdown-item" onSelect={() => addLineAfter(line.id)}><Plus size={14} />Add line below</DropdownMenu.Item>
                    <DropdownMenu.Item className="dropdown-item" onSelect={() => duplicateLine(line.id)}><Copy size={14} />Duplicate</DropdownMenu.Item>
                    <DropdownMenu.Item className="dropdown-item" disabled={index === 0} onSelect={() => moveLine(line.id, -1)}><ArrowUp size={14} />Move up</DropdownMenu.Item>
                    <DropdownMenu.Item className="dropdown-item" disabled={index === lines.length - 1} onSelect={() => moveLine(line.id, 1)}><ArrowDown size={14} />Move down</DropdownMenu.Item>
                    <DropdownMenu.Separator className="my-1 h-px bg-border" />
                    <DropdownMenu.Item className="dropdown-item text-accent" onSelect={() => removeLine(line)}><Trash2 size={14} />Delete line</DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </div>
            {renderExtra && <div className="ql-extra">{renderExtra(line, index)}</div>}
          </div>
        );
      })}
      {message && <p className="q-error mt-3" role="alert">{message}</p>}
      <Button variant="outline" className="mt-4 h-11" onClick={() => addLineAfter()}>
        <Plus size={15} />
        Add line
      </Button>
    </section>
  );
}

function LineCell({
  area, label, path, error, value, onChange, text, step, min, max, disabled,
}: {
  area: string;
  label: string;
  path: string;
  error?: string;
  value: string | number;
  onChange: (value: string) => void;
  text?: boolean;
  step?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
}) {
  const id = lineFieldId(path);
  return (
    <div className={cn(area, "q-field")}>
      <label className="ql-label" htmlFor={id}>{label}</label>
      <input
        id={id}
        className={cn("q-input", !text && "q-num")}
        type={text ? "text" : "number"}
        inputMode={text ? undefined : "decimal"}
        step={step}
        min={text ? undefined : min ?? "0"}
        max={max}
        disabled={disabled}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        title={error}
        onFocus={text ? undefined : (event) => event.target.select()}
        onChange={(event) => onChange(event.target.value)}
      />
      {error && <p id={`${id}-error`} className="q-error">{error}</p>}
    </div>
  );
}
