import { useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { cn } from "../../lib/utils";

interface Toast {
  id: string;
  title: string;
  description?: string;
  action?: { label: string; href: string };
  tone?: "default" | "error";
}
let toasts: Toast[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
export function dismissToast(id: string) {
  toasts = toasts.filter((item) => item.id !== id);
  emit();
}
export function toast(input: Omit<Toast, "id">) {
  const item = { ...input, id: `${Date.now()}${Math.random()}` };
  toasts = [...toasts.slice(-2), item];
  emit();
  setTimeout(() => dismissToast(item.id), 6000);
}

export function Toaster() {
  const items = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => toasts,
  );
  return (
    <div
      className="fixed inset-x-4 bottom-4 z-[90] flex flex-col gap-2 sm:left-auto sm:w-96"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
    >
      {items.map((item) => (
        <div
          key={item.id}
          role={item.tone === "error" ? "alert" : "status"}
          className={cn(
            "flex items-start gap-3 rounded-2xl border border-border bg-card p-4 text-sm shadow-float animate-entrance",
            item.tone === "error" && "border-accent/40",
          )}
        >
          <div className="min-w-0 flex-1">
            <p className={cn("font-medium", item.tone === "error" && "text-accent")}>
              {item.title}
            </p>
            {item.description && (
              <p className="mt-1 text-xs text-muted-foreground">{item.description}</p>
            )}
            {item.action && (
              <a
                href={item.action.href}
                className="mt-2 inline-block text-xs font-medium underline underline-offset-4"
                onClick={() => dismissToast(item.id)}
              >
                {item.action.label}
              </a>
            )}
          </div>
          <button
            type="button"
            className="icon-button -m-3"
            aria-label="Dismiss notification"
            onClick={() => dismissToast(item.id)}
          >
            <X size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
