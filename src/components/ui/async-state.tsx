import { AlertCircle, Inbox, RotateCcw } from "lucide-react";
import { Button } from "./button";
export function CardSkeleton({ className = "" }: { className?: string }) {
  return (
    <div
      className={`dashboard-card skeleton-card ${className}`}
      role="status"
      aria-label="Loading dashboard card"
    >
      <div className="skeleton h-3 w-32" />
      <div className="skeleton mt-6 h-8 w-40" />
      <div className="skeleton mt-6 h-20 w-full" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}
export function DataState({
  error = false,
  onRetry,
  title,
}: {
  error?: boolean;
  onRetry?: () => void;
  title?: string;
}) {
  return (
    <div className="flex min-h-40 flex-col items-center justify-center gap-3 text-center">
      {error ? (
        <AlertCircle className="text-accent" size={24} />
      ) : (
        <Inbox className="text-muted-foreground" size={24} />
      )}
      <p className="text-sm text-muted-foreground">
        {title ??
          (error ? "We couldn’t load this data." : "No data to display yet.")}
      </p>
      {error && onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RotateCcw size={13} />
          Try again
        </Button>
      )}
    </div>
  );
}
