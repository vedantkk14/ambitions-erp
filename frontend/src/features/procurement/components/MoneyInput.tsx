import { useEffect, useState } from "react";
import { fromMinor, toMinor } from "../lib/calc";

/** Edits a major-unit amount (12.50) while the form stores integer minor units (1250). */
export function MoneyInput({ value, onChange, currency, id, disabled, onBlur, ...aria }: {
  value: number | null | undefined;
  onChange: (minor: number) => void;
  currency?: string;
  id?: string;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  onBlur?: () => void;
  "aria-label"?: string;
}) {
  const fmt = (v: number | null | undefined) => (v == null ? "" : fromMinor(v).toFixed(2));
  const [text, setText] = useState(fmt(value));
  useEffect(() => {
    // Sync external resets without clobbering what the user is typing.
    if (toMinor(Number(text) || 0) !== (value ?? 0)) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className="proc-input proc-affix">
      {currency && <span className="text-muted-foreground">{currency}</span>}
      <input
        id={id}
        inputMode="decimal"
        disabled={disabled}
        {...aria}
        value={text}
        onChange={(e) => {
          const v = e.target.value.replace(/[^\d.]/g, "");
          setText(v);
          onChange(toMinor(Number(v) || 0));
        }}
        onBlur={() => { setText(fmt(value)); onBlur?.(); }}
      />
    </div>
  );
}
