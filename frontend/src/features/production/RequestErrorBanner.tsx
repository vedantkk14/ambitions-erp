import { ApiError } from "../../shared/auth/api";

const fieldLabel = (key: string) =>
  key === "non_field_errors" ? null : key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Turns a DRF-style {field: [messages]} payload, or a domain-error details object, into reader-facing lines. */
export function fieldMessages(details: unknown): string[] {
  if (details == null || typeof details !== "object") return [];
  if (Array.isArray((details as { reasons?: unknown }).reasons)) return (details as { reasons: string[] }).reasons;
  if (Array.isArray((details as { work_orders?: unknown }).work_orders))
    return [`Started work orders: ${(details as { work_orders: string[] }).work_orders.join(", ")}`];
  if (Array.isArray((details as { items?: unknown }).items))
    return [`Short items: ${(details as { items: string[] }).items.join(", ")}`];
  return Object.entries(details as Record<string, unknown>).flatMap(([key, value]) => {
    const texts = (Array.isArray(value) ? value : [value]).map(String);
    const label = fieldLabel(key);
    return texts.map((text) => (label ? `${label}: ${text}` : text));
  });
}

export function RequestErrorBanner({ error, onReload }: { error: Error; onReload?: () => void }) {
  const messages = error instanceof ApiError ? fieldMessages(error.details) : [];
  const versionConflict = error instanceof ApiError && error.code === "version_conflict";
  return (
    <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
      <p>
        {versionConflict
          ? "This record was changed by someone else."
          : messages.length
            ? "Couldn’t complete this action:"
            : error.message}
      </p>
      {messages.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {messages.map((text, index) => <li key={index}>{text}</li>)}
        </ul>
      )}
      {versionConflict && onReload && (
        <button type="button" className="mt-2 font-medium underline" onClick={onReload}>
          Reload
        </button>
      )}
    </div>
  );
}
