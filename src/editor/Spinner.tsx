// The one spinner of the app (TKT-59): the Save dialog's cards and the waits of spec 7.1. It always takes its place, so nothing
// moves when it comes or goes; hidden, it fades out with every other control and stops being painted.
import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export function Spinner({ on, className }: { on: boolean; className?: string }) {
  return (
    <LoaderCircle
      aria-hidden
      className={cn("shrink-0 animate-spin text-muted-foreground transition-[opacity,visibility]", !on && "invisible opacity-0", className)}
    />
  );
}
