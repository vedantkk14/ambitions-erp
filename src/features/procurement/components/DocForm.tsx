import { useEffect, useRef, useState, type ReactNode } from "react";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { History, Loader2, Save } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { Banner } from "./Field";
import { ConflictBanner } from "./DocDetail";
import { ApiError, isConflict } from "../api";
import { registerLeaveGuard } from "../hooks/use-route";
import { formatDate } from "../lib/format";
import { t, tMsg } from "../i18n";

const DRAFT_PREFIX = "proc-draft:";

export function clearDraft(key: string) {
  try { localStorage.removeItem(DRAFT_PREFIX + key); } catch { /* storage disabled */ }
}

/**
 * Form shell for every create/edit page:
 * - RHF + Zod (the page owns `useForm`), server field errors mapped back onto fields
 * - draft autosave to localStorage with a restore prompt
 * - unsaved-changes guard (in-app links, programmatic navigation, reload)
 * - double-submit lock, 409 conflict banner, sticky totals/action bar
 */
export function DocForm<TIn extends FieldValues, TOut>({
  form, onSubmit, onSuccess, draftKey, cancelHref, submitLabel, totals, extraActions, onReload, readOnlyReason, children,
}: {
  form: UseFormReturn<TIn, unknown, TOut>;
  onSubmit: (values: TOut) => Promise<unknown>;
  onSuccess?: (result: unknown) => void;
  draftKey?: string;
  cancelHref: string;
  submitLabel: string;
  totals?: ReactNode;
  extraActions?: ReactNode;
  onReload?: () => void;
  readOnlyReason?: string;
  children: ReactNode;
}) {
  const { isDirty, errors, submitCount } = form.formState;
  const saved = useRef(false);
  const lock = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [rootError, setRootError] = useState("");
  const [draft, setDraft] = useState<{ at: number; values: TIn } | null>(() => {
    if (!draftKey) return null;
    try {
      const raw = localStorage.getItem(DRAFT_PREFIX + draftKey);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  });

  const dirtyRef = useRef(false);
  dirtyRef.current = isDirty && !saved.current && !readOnlyReason;
  useEffect(() => registerLeaveGuard({ dirty: () => dirtyRef.current }), []);

  // Autosave: debounce writes while the form is dirty.
  useEffect(() => {
    if (!draftKey || readOnlyReason) return;
    let timer: ReturnType<typeof setTimeout>;
    const sub = form.watch((values) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!dirtyRef.current) return;
        try { localStorage.setItem(DRAFT_PREFIX + draftKey, JSON.stringify({ at: Date.now(), values })); } catch { /* quota / disabled */ }
      }, 800);
    });
    return () => { clearTimeout(timer); sub.unsubscribe(); };
  }, [draftKey, form, readOnlyReason]);

  const submit = form.handleSubmit(async (values) => {
    if (lock.current) return;
    lock.current = true;
    setSubmitting(true);
    setConflict(false);
    setRootError("");
    try {
      const result = await onSubmit(values);
      saved.current = true;
      dirtyRef.current = false;
      if (draftKey) clearDraft(draftKey);
      onSuccess?.(result);
    } catch (e) {
      if (isConflict(e)) setConflict(true);
      else if (e instanceof ApiError && e.fields) {
        for (const [field, message] of Object.entries(e.fields)) form.setError(field as Path<TIn>, { message }, { shouldFocus: true });
      } else setRootError(e instanceof ApiError ? e.message : "errors.server");
    } finally {
      lock.current = false;
      setSubmitting(false);
    }
  });

  const errorCount = countErrors(errors);

  return (
    <form onSubmit={submit} noValidate className="proc-page proc-form">
      {draft && (
        <Banner tone="info" action={
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => { clearDraft(draftKey!); setDraft(null); }}>{t("draft.discard")}</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => { form.reset(draft.values, { keepDefaultValues: true }); setDraft(null); }}><History size={13} />{t("draft.restore")}</Button>
          </div>
        }>
          {t("draft.found", { date: formatDate(new Date(draft.at).toISOString()) })}
        </Banner>
      )}
      {readOnlyReason && <Banner tone="warning">{readOnlyReason}</Banner>}
      {conflict && <ConflictBanner onReload={() => { setConflict(false); onReload?.(); }} />}
      {rootError && <Banner tone="danger">{tMsg(rootError)}</Banner>}
      {submitCount > 0 && errorCount > 0 && <Banner tone="danger">{t("form.fixErrors", { n: errorCount })}</Banner>}

      <fieldset disabled={!!readOnlyReason} className="proc-form-body">{children}</fieldset>

      <div className="proc-form-bar">
        <div className="min-w-0 flex-1">{totals}</div>
        <div className="flex shrink-0 items-center gap-2">
          {isDirty && !submitting && <span className="hidden text-[11px] text-muted-foreground lg:inline">{t("form.unsaved")}</span>}
          <Button type="button" variant="outline" asChild><a href={cancelHref}>{t("common.cancel")}</a></Button>
          {extraActions}
          {!readOnlyReason && (
            <Button type="submit" disabled={submitting} aria-busy={submitting}>
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}{submitLabel}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

function countErrors(obj: unknown): number {
  if (!obj || typeof obj !== "object") return 0;
  if ("message" in obj && typeof (obj as { message: unknown }).message === "string") return 1;
  return Object.values(obj).reduce<number>((n, v) => n + countErrors(v), 0);
}

/** Read a nested error message by dotted path. */
export function errorAt(errors: unknown, path: string): string | undefined {
  let cur: unknown = errors;
  for (const p of path.split(".")) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur && typeof cur === "object" && "message" in cur ? String((cur as { message: unknown }).message) : undefined;
}
