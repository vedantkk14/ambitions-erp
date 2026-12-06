import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";
import { cn } from "../../../lib/utils";
import { tMsg } from "../i18n";

/**
 * Label + control + hint/error with correct ids and aria wiring.
 * The single child control receives id, aria-invalid and aria-describedby.
 */
export function Field({ label, error, hint, required, className, children, wide }: {
  label: ReactNode;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  className?: string;
  wide?: boolean;
  children: ReactElement<Record<string, unknown>>;
}) {
  const id = useId();
  const describedBy = [error && `${id}-err`, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined;
  const control = isValidElement(children)
    ? cloneElement(children, { id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy, "aria-required": required || undefined })
    : children;
  return (
    <div className={cn("proc-field", wide && "is-wide", className)}>
      <label htmlFor={id}>
        {label}
        {required && <span aria-hidden="true" className="proc-required">*</span>}
      </label>
      {control}
      {hint && !error && <p id={`${id}-hint`} className="proc-hint">{hint}</p>}
      {error && <p id={`${id}-err`} role="alert" className="proc-error">{tMsg(error)}</p>}
    </div>
  );
}

export function FormSection({ title, description, children, actions }: { title: string; description?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="dashboard-card proc-form-section">
      <header className="proc-section-head">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {actions}
      </header>
      <div className="proc-form-grid">{children}</div>
    </section>
  );
}

export function Banner({ tone = "info", children, action }: { tone?: "info" | "warning" | "danger" | "success"; children: ReactNode; action?: ReactNode }) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("proc-banner", `tone-${tone}`)}>
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}
