import { useMemo } from "react";
import { Combobox } from "../../components/ui/combobox";
import { useEnquiryOptions } from "../../hooks/useEnquiries";
import type { EnquiryOption } from "../../types/enquiry";

const NONE: EnquiryOption = { id: -1, number: "", name: "No enquiry", mobile: "", statusName: "", customerId: null };

/** Picks the client enquiry a quotation answers. Lost enquiries are not offered. */
export function EnquiryPicker({
  id, value, onChange,
}: { id: string; value: number | null; onChange: (option: EnquiryOption | null) => void }) {
  const options = useEnquiryOptions();
  const items = useMemo(() => [NONE, ...(options.data ?? [])], [options.data]);
  return (
    <Combobox<EnquiryOption>
      id={id}
      items={items}
      value={value === null ? null : String(value)}
      getKey={(o) => String(o.id)}
      getLabel={(o) => (o.id === -1 ? "No enquiry" : `${o.number} · ${o.name}`)}
      getSearchText={(o) => `${o.number} ${o.name} ${o.mobile}`}
      renderItem={(o) =>
        o.id === -1 ? <span>No enquiry</span> : (
          <>
            <span className="flex items-center gap-2 font-medium"><span className="truncate">{o.number} · {o.name}</span></span>
            <span className="truncate text-xs text-muted-foreground">{o.mobile} · {o.statusName}{o.customerId ? " · customer" : ""}</span>
          </>
        )
      }
      onChange={(o) => onChange(o.id === -1 ? null : o)}
      placeholder={options.isLoading ? "Loading…" : "Search enquiries…"}
      label="Client enquiry"
    />
  );
}
