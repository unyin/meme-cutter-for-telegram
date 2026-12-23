import { useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Props = {
  label: string;
  value: number;
  /** Receives any number typed; the owner clamps it. */
  onCommit: (value: number) => void;
  suffix: string;
  decimals?: number;
  readOnly?: boolean;
  disabled?: boolean;
  className?: string;
};

/**
 * Commits on Enter or on leaving the box, so typing the "3" of "300" changes nothing yet; Esc puts the old
 * value back. Afterwards it always shows the real value, so 600 typed into a 512 side snaps back (spec 5.4).
 */
export function NumberBox({ label, value, onCommit, suffix, decimals = 0, readOnly, disabled, className }: Props) {
  // What is being typed; `null` shows the value.
  const [text, setText] = useState<string | null>(null);
  const shown = value.toFixed(decimals);

  const leave = () => {
    // Text left as it was is not a change: the exact value may have more decimals than it shows.
    if (text !== null && text !== shown) {
      const typed = Number.parseFloat(text.replace(",", "."));
      if (Number.isFinite(typed)) onCommit(typed);
    }
    setText(null);
  };

  return (
    <div className={cn("relative", className)}>
      <Input
        aria-label={label}
        inputMode="decimal"
        // Opacity joins the colours, so locking a side changes all of the box at one pace.
        className={cn("h-7 px-2 pr-7 text-right text-sm tabular-nums transition-[color,background-color,border-color,opacity]", readOnly && "opacity-60")}
        value={text ?? shown}
        // Undo and Redo mean the typing only while there is some (commands.ts).
        data-typing={text === null ? undefined : ""}
        readOnly={readOnly}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={leave}
        onKeyDown={(e) => {
          // Ours alone, or macOS also acts on the key (a beep, leaving full screen).
          if (e.key === "Enter" || e.key === "Escape") e.preventDefault();
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setText(null);
        }}
      />
      <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span>
    </div>
  );
}
