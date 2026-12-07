import type { ReactNode } from "react";
import { Field } from "../sales/ui";
import { MasterSelect, useMasterRecord } from "./MasterSelect";
import type { MasterKey } from "../../masters/registry";

export interface Classification {
  sectorId?: number | null;
  jobTypeId?: number | null;
  scopeOfWorkId?: number | null;
}
const parts = [
  { field: "sectorId", key: "enquiry-sectors", label: "Sector" },
  { field: "jobTypeId", key: "job-types", label: "Job type" },
  { field: "scopeOfWorkId", key: "scopes-of-work", label: "Scope of work" },
] as const;

/** Optional sector / job type / scope selects shared by the quotation and order forms. */
export function ClassificationFields({
  form, set, idPrefix,
}: { form: Classification; set: (field: (typeof parts)[number]["field"], value: number | null) => void; idPrefix: string }) {
  return (
    <>
      {parts.map((p) => (
        <Field key={p.field} label={`${p.label} (optional)`} htmlFor={`${idPrefix}-${p.field}`}>
          <MasterSelect masterKey={p.key} id={`${idPrefix}-${p.field}`} clearable value={form[p.field] ?? null} onChange={(id) => set(p.field, id)} placeholder="Not set" />
        </Field>
      ))}
    </>
  );
}

/** Name of one master record, with a dash while loading or when unset. */
export function MasterName({ masterKey, id }: { masterKey: MasterKey; id: number | null | undefined }) {
  const record = useMasterRecord(masterKey, id);
  if (id == null) return <>—</>;
  return <>{record ? (record.is_active ? record.name : `${record.name} (inactive)`) : "…"}</>;
}

/** Detail-page rows: `<div><dt/><dd/></div>` for each set classification. */
export function ClassificationRows({ value }: { value: Classification }): ReactNode {
  return (
    <>
      {parts.map((p) => (
        <div key={p.field}><dt>{p.label}</dt><dd><MasterName masterKey={p.key} id={value[p.field]} /></dd></div>
      ))}
    </>
  );
}

/** Print line: "Sector: X · Job type: Y · Scope: Z" (only the parts that are set). */
export function ClassificationPrintLine({ value }: { value: Classification }) {
  const set = parts.filter((p) => value[p.field] != null);
  if (!set.length) return null;
  return (
    <p>
      {set.map((p, i) => (
        <span key={p.field}>{i > 0 && " · "}{p.label}: <MasterName masterKey={p.key} id={value[p.field]} /></span>
      ))}
    </p>
  );
}
