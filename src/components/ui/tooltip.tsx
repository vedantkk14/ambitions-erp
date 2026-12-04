import * as Tooltip from "@radix-ui/react-tooltip";
import type { ReactNode } from "react";
export const TooltipProvider = Tooltip.Provider;
export function Tip({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <Tooltip.Root delayDuration={150}>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={8}
          className="z-[100] max-w-64 rounded-xl bg-primary px-3 py-2 text-xs text-primary-foreground shadow-float"
        >
          {label}
          <Tooltip.Arrow className="fill-primary" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
