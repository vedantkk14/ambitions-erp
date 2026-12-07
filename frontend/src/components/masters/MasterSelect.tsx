import { useMemo } from "react";
import { Combobox } from "../ui/combobox";
import { useMasterList } from "../../hooks/useMasters";
import type { MasterKey } from "../../masters/registry";
import type { MasterRecord } from "../../masters/types";

export interface MasterSelectProps {
  masterKey: MasterKey;
  value: number | null | undefined;
  onChange: (id: number | null, record: MasterRecord | null) => void;
  /** Narrow the choices, e.g. `(t) => t.can_sell === true`. */
  filter?: (record: MasterRecord) => boolean;
  id?: string;
  label?: string;
  placeholder?: string;
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
  /** Offer an empty choice (for optional fields). */
  clearable?: boolean;
  className?: string;
}

const CLEAR = "__clear__";
const label = (r: MasterRecord) => (r.is_active ? r.name : `${r.name} (inactive)`);

/**
 * Picker for any master. Shows active records only; a saved value that has since been
 * deactivated stays visible as "Name (inactive)" so old documents keep rendering.
 */
export function MasterSelect({
  masterKey, value, onChange, filter, id, label: ariaLabel, placeholder = "Select…",
  invalid, describedBy, disabled, clearable, className,
}: MasterSelectProps) {
  const { data = [], isLoading, isError } = useMasterList(masterKey);
  const items = useMemo(
    () => data.filter((r) => (r.is_active && (!filter || filter(r))) || r.id === value),
    [data, filter, value],
  );
  const options = useMemo(
    () => (clearable ? [{ id: -1, name: "None", is_active: true } as MasterRecord, ...items] : items),
    [clearable, items],
  );
  return (
    <Combobox<MasterRecord>
      id={id ?? `master-${masterKey}`}
      items={options}
      value={value == null ? null : String(value)}
      getKey={(r) => (r.id === -1 ? CLEAR : String(r.id))}
      getLabel={label}
      getSearchText={(r) => `${r.code} ${r.name}`}
      renderItem={(r) => (
        <span className="flex items-center gap-2">
          {typeof r.color === "string" && (
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden="true" />
          )}
          <span className="min-w-0 truncate">{label(r)}</span>
          {r.id !== -1 && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{r.code}</span>}
        </span>
      )}
      onChange={(r) => (r.id === -1 ? onChange(null, null) : onChange(r.id, r))}
      placeholder={isLoading ? "Loading…" : isError ? "Couldn’t load list" : placeholder}
      invalid={invalid}
      describedBy={describedBy}
      label={ariaLabel}
      disabled={disabled || isLoading}
      className={className}
    />
  );
}

/** Read-only name (and colour dot) of one master record; falls back to a dash. */
export function useMasterRecord(masterKey: MasterKey, id: number | null | undefined) {
  const { data } = useMasterList(masterKey);
  return id == null ? undefined : data?.find((r) => r.id === id);
}
