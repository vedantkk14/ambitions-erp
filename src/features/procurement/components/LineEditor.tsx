import { useState, type ReactNode } from "react";
import { useFieldArray, type UseFormReturn } from "react-hook-form";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Modal } from "../../../components/ui/dialog";
import { Field } from "./Field";
import { errorAt } from "./DocForm";
import { useIsMobile } from "../hooks/use-media";
import { cn } from "../../../lib/utils";
import { t, tMsg } from "../i18n";

export interface LineField {
  name: string;
  label: string;
  type?: "text" | "number" | "date" | "select" | "checkbox" | "email" | "tel";
  options?: { value: string; label: string }[];
  required?: boolean;
  step?: string;
  /** CSS width for the desktop column. */
  width?: string;
  /** Custom control (pickers, money inputs). Receives the row index. */
  render?: (index: number, invalid: boolean) => ReactNode;
  hidden?: boolean;
}

/**
 * Editable lines bound to an RHF field array.
 * Desktop: inline table. Mobile (<768): stacked summary cards; editing happens in a
 * bottom sheet so inputs are full-width with 44px targets.
 */
export function LineEditor({
  // Generic over any form: RHF's path types can't be expressed for a reusable editor.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  form, name, fields, newRow, addLabel, summary, readOnly, emptyText, rowError, maxRows,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  form: UseFormReturn<any, any, any>;
  name: string;
  fields: LineField[];
  newRow: () => Record<string, unknown>;
  addLabel: string;
  /** Mobile card summary. */
  summary: (index: number) => ReactNode;
  readOnly?: boolean;
  emptyText?: string;
  /** Extra row-level message (e.g. server validation). */
  rowError?: (index: number) => string | undefined;
  maxRows?: number;
}) {
  const isMobile = useIsMobile();
  const { fields: rows, append, remove } = useFieldArray({ control: form.control, name });
  const [editing, setEditing] = useState<number | null>(null);
  const visible = fields.filter((f) => !f.hidden);
  const arrayError = errorAt(form.formState.errors, name);

  const control = (f: LineField, i: number, mobile: boolean) => {
    const path = `${name}.${i}.${f.name}`;
    const err = errorAt(form.formState.errors, path);
    if (f.render) return f.render(i, !!err);
    const common = { "aria-label": mobile ? undefined : `${f.label} ${i + 1}`, "aria-invalid": err ? true : undefined, ...form.register(path) };
    if (f.type === "select") return <select className="proc-select" {...common}>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
    if (f.type === "checkbox") return <input type="checkbox" className="proc-check" {...common} />;
    return <input className="proc-input" type={f.type ?? "text"} step={f.step} inputMode={f.type === "number" ? "decimal" : undefined} {...common} />;
  };

  const add = () => {
    append(newRow(), { shouldFocus: !isMobile });
    if (isMobile) setEditing(rows.length);
  };

  return (
    <div className="proc-lines">
      {arrayError && <p role="alert" className="proc-error mb-2">{tMsg(arrayError)}</p>}
      {rows.length === 0 && <p className="py-5 text-center text-sm text-muted-foreground">{emptyText ?? t("lines.empty")}</p>}

      {rows.length > 0 && !isMobile && (
        <div className="desktop-table proc-line-table">
          <table>
            <thead>
              <tr>
                <th scope="col" className="w-8">#</th>
                {visible.map((f) => <th key={f.name} scope="col" style={{ width: f.width, minWidth: f.width?.endsWith("px") ? f.width : undefined }}>{f.label}{f.required && <span aria-hidden="true" className="proc-required">*</span>}</th>)}
                {!readOnly && <th scope="col" className="w-12"><span className="sr-only">{t("common.actions")}</span></th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const re = rowError?.(i);
                return (
                  <tr key={row.id} className={cn(re && "has-error")}>
                    <td className="text-muted-foreground">{i + 1}</td>
                    {visible.map((f) => {
                      const err = errorAt(form.formState.errors, `${name}.${i}.${f.name}`);
                      return (
                        <td key={f.name} className="align-top">
                          {control(f, i, false)}
                          {err && <p className="proc-error" role="alert">{tMsg(err)}</p>}
                        </td>
                      );
                    })}
                    {!readOnly && (
                      <td className="align-top">
                        <button type="button" className="proc-icon-btn" aria-label={t("lines.remove", { n: i + 1 })} onClick={() => remove(i)}><Trash2 size={15} /></button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.some((_, i) => rowError?.(i)) && (
            <ul className="mt-2 space-y-1">
              {rows.map((_, i) => rowError?.(i) && <li key={i} className="proc-error">{t("lines.row", { n: i + 1 })}: {rowError(i)}</li>)}
            </ul>
          )}
        </div>
      )}

      {rows.length > 0 && isMobile && (
        <ul className="proc-line-cards">
          {rows.map((row, i) => {
            const hasErr = !!errorAt(form.formState.errors, `${name}.${i}`) || !!rowError?.(i);
            return (
              <li key={row.id} className={cn(hasErr && "has-error")}>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] text-muted-foreground">{t("lines.row", { n: i + 1 })}</p>
                  {summary(i)}
                  {hasErr && <p className="proc-error">{rowError?.(i) ?? t("lines.rowHasErrors")}</p>}
                </div>
                <div className="flex shrink-0 gap-1">
                  <button type="button" className="proc-icon-btn" aria-label={t("lines.edit", { n: i + 1 })} onClick={() => setEditing(i)}><Pencil size={15} /></button>
                  {!readOnly && <button type="button" className="proc-icon-btn" aria-label={t("lines.remove", { n: i + 1 })} onClick={() => remove(i)}><Trash2 size={15} /></button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {!readOnly && (!maxRows || rows.length < maxRows) && (
        <Button type="button" variant="outline" size="sm" className="mt-3 proc-tap" onClick={add}><Plus size={13} />{addLabel}</Button>
      )}

      <Modal open={editing !== null && isMobile} onOpenChange={(o) => !o && setEditing(null)} title={t("lines.row", { n: (editing ?? 0) + 1 })} sheet>
        {editing !== null && rows[editing] && (
          <div className="space-y-3">
            {visible.map((f) => (
              <Field key={f.name} label={f.label} required={f.required} error={errorAt(form.formState.errors, `${name}.${editing}.${f.name}`)}>
                {control(f, editing, true) as React.ReactElement<Record<string, unknown>>}
              </Field>
            ))}
            <div className="proc-dialog-actions">
              <Button type="button" onClick={async () => { if (await form.trigger(`${name}.${editing}`)) setEditing(null); }}>{t("common.done")}</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
