import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** An icon-only Button: `label` is both its accessible name and its tooltip. */
export function IconButton({ label, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return (
    // Disabling the tooltip too closes one left open on a button that has just become disabled.
    <Tooltip disabled={props.disabled}>
      <TooltipTrigger render={<Button aria-label={label} {...props} />} />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
