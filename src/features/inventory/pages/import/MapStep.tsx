import { AlertCircle } from "lucide-react";
import { cleanText, missingRequired } from "../../lib/inventory";
import { IMPORT_FIELDS, REQUIRED_FIELDS, type ColumnMapping, type ImportField } from "../../types";
import { t, type I18nKey } from "../../i18n";
import type { ParsedFile } from "./parse";

export const fieldLabel = (f: ImportField) => t(`imp.field.${f}` as I18nKey);

/** Column mapping with auto-match, one column per field, and a 5-row preview. */
export function MapStep({ parsed, mapping, onChange }: { parsed: ParsedFile; mapping: ColumnMapping; onChange: (m: ColumnMapping) => void }) {
  const used = new Map<number, ImportField>();
  for (const f of IMPORT_FIELDS) if (mapping[f] != null) used.set(mapping[f]!, f);
  const missing = missingRequired(mapping);
  const mapped = IMPORT_FIELDS.filter((f) => mapping[f] != null);
  const preview = parsed.rows.slice(0, 5);

  return (
    <>
      <div>
        <h3 className="proc-subhead">{t("imp.map.title")}</h3>
        <p className="text-xs text-muted-foreground">{t("imp.map.help")}</p>
      </div>
      <div className="inv-map-grid">
        {IMPORT_FIELDS.map((f) => {
          const required = REQUIRED_FIELDS.includes(f);
          const id = `map-${f}`;
          const col = mapping[f];
          return (
            <div key={f} className="proc-field">
              <label htmlFor={id}>{fieldLabel(f)}{required ? <span aria-hidden="true" className="proc-required">*</span> : <span className="ms-1 font-normal text-muted-foreground">({t("imp.optional")})</span>}</label>
              <select id={id} className="proc-select" value={col ?? ""} aria-invalid={required && col == null ? true : undefined} aria-required={required}
                onChange={(e) => onChange({ ...mapping, [f]: e.target.value === "" ? null : Number(e.target.value) })}>
                <option value="">{t("imp.map.none")}</option>
                {parsed.headers.map((h, i) => {
                  const takenBy = used.get(i);
                  return <option key={i} value={i} disabled={!!takenBy && takenBy !== f}>{h}{takenBy && takenBy !== f ? ` — ${fieldLabel(takenBy)}` : ""}</option>;
                })}
              </select>
              {col != null && <p className="proc-hint truncate">{t("imp.map.sample")}: {cleanText(parsed.rows[0]?.[col]) || "—"}</p>}
            </div>
          );
        })}
      </div>
      {missing.length > 0 && (
        <p className="proc-warning-line" role="status"><AlertCircle size={13} />{t("imp.map.missing", { fields: missing.map(fieldLabel).join(", ") })}</p>
      )}
      <div>
        <h3 className="proc-subhead">{t("imp.map.preview", { n: preview.length })}</h3>
        <div className="desktop-table inv-preview">
          <table>
            <thead><tr>{mapped.map((f) => <th key={f} scope="col">{fieldLabel(f)}<span className="block font-normal opacity-70">{parsed.headers[mapping[f]!]}</span></th>)}</tr></thead>
            <tbody>{preview.map((r, i) => <tr key={i}>{mapped.map((f) => <td key={f}>{cleanText(r[mapping[f]!]) || <span className="text-muted-foreground">—</span>}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </div>
    </>
  );
}
