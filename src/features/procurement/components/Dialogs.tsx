import { useEffect, useId, useState, type ReactNode } from "react";
import { Modal } from "../../../components/ui/dialog";
import { Button } from "../../../components/ui/button";
import { useLeavePrompt } from "../hooks/use-route";
import { t } from "../i18n";

/** Confirm dialog; renders as a bottom sheet on mobile (Radix traps focus). */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, danger, onConfirm, children }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void | Promise<unknown>;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={title} description={description} sheet>
      {children}
      <div className="proc-dialog-actions">
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
        <Button
          type="button"
          className={danger ? "!bg-[#b4441f] !text-white" : undefined}
          disabled={busy}
          onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}
        >
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

/** Mandatory-reason dialog (reject, blacklist, short-close …). */
export function ReasonDialog({ open, onOpenChange, title, label, confirmLabel, onConfirm, minLength = 5, children }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  label: string;
  confirmLabel: string;
  onConfirm: (reason: string) => Promise<unknown>;
  minLength?: number;
  children?: ReactNode;
}) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setReason(""); setTouched(false); } }, [open]);
  const invalid = reason.trim().length < minLength;
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={title} sheet>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setTouched(true);
          if (invalid || busy) return;
          setBusy(true);
          try { await onConfirm(reason.trim()); } finally { setBusy(false); }
        }}
      >
        {children}
        <div className="proc-field">
          <label htmlFor={id}>{label}<span aria-hidden="true" className="proc-required">*</span></label>
          <textarea id={id} className="proc-input min-h-24 py-2" value={reason} aria-invalid={touched && invalid} aria-required
            aria-describedby={touched && invalid ? `${id}-e` : undefined} onChange={(e) => setReason(e.target.value)} />
          {touched && invalid && <p id={`${id}-e`} role="alert" className="proc-error">{t("v.reasonMin", { n: minLength })}</p>}
        </div>
        <div className="proc-dialog-actions">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button type="submit" disabled={busy}>{confirmLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Rendered once by the router; shows when a dirty form blocks navigation. */
export function LeaveGuardDialog() {
  const { open, confirm, cancel } = useLeavePrompt();
  return (
    <ConfirmDialog open={open} onOpenChange={(o) => { if (!o) cancel(); }} title={t("guard.title")} description={t("guard.body")} confirmLabel={t("guard.leave")} danger onConfirm={confirm} />
  );
}
