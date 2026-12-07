import { Field } from "../sales/ui";
import { MasterSelect } from "./MasterSelect";
import { MasterName } from "./SalesClassification";

export interface Geography {
  issuingLocationId?: number | null;
  siteCountryId?: number | null;
  siteStateId?: number | null;
}
const parts = [
  { field: "issuingLocationId", key: "locations", label: "Issued from" },
  { field: "siteCountryId", key: "countries", label: "Site country" },
  { field: "siteStateId", key: "states", label: "Site state/county" },
] as const;

/** Issuing branch and project-site country/state for a quotation. */
export function GeographyFields({
  form, set,
}: { form: Geography; set: (field: keyof Geography, value: number | null) => void }) {
  return (
    <>
      <Field label="Issued from (optional)" htmlFor="qf-issuingLocationId">
        <MasterSelect masterKey="locations" id="qf-issuingLocationId" clearable placeholder="Not set"
          value={form.issuingLocationId ?? null} onChange={(id) => set("issuingLocationId", id)} />
      </Field>
      <Field label="Site country (optional)" htmlFor="qf-siteCountryId">
        <MasterSelect masterKey="countries" id="qf-siteCountryId" clearable placeholder="Not set"
          value={form.siteCountryId ?? null}
          onChange={(id) => { set("siteCountryId", id); if (id !== form.siteCountryId) set("siteStateId", null); }} />
      </Field>
      <Field label="Site state/county (optional)" htmlFor="qf-siteStateId">
        <MasterSelect masterKey="states" id="qf-siteStateId" clearable disabled={form.siteCountryId == null}
          placeholder={form.siteCountryId == null ? "Choose a country first" : "Not set"}
          filter={(r) => r.country === form.siteCountryId}
          value={form.siteStateId ?? null} onChange={(id) => set("siteStateId", id)} />
      </Field>
    </>
  );
}

export function GeographyRows({ value }: { value: Geography }) {
  return (
    <>
      {parts.map((p) => (
        <div key={p.field}><dt>{p.label}</dt><dd><MasterName masterKey={p.key} id={value[p.field]} /></dd></div>
      ))}
    </>
  );
}

export function GeographyPrintLine({ value }: { value: Geography }) {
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
