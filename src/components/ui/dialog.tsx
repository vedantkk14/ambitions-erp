import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  sheet = false,
  side = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  sheet?: boolean;
  /** Right-hand drawer on desktop (bottom sheet on mobile when combined with `sheet`). */
  side?: boolean;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay" />
        <DialogPrimitive.Content
          className={cn("dialog-content", sheet && "bottom-sheet", side && "side-sheet")}
        >
          <DialogPrimitive.Title className="text-xl font-semibold tracking-tight pr-10">
            {title}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description
            className={cn(
              "mt-2 text-sm text-muted-foreground",
              !description && "sr-only",
            )}
          >
            {description ?? "View details and available actions."}
          </DialogPrimitive.Description>
          <DialogPrimitive.Close
            className="absolute right-4 top-4 icon-button"
            aria-label="Close dialog"
          >
            <X size={18} />
          </DialogPrimitive.Close>
          <div className="mt-6">{children}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
