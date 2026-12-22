// Layout A shell (spec 5): top toolbar, bottom Suggestion bar with the notice strip, right inspector.
// Every element that updates has a fixed size; only its contents change.
import type { ComponentProps } from "react";
import { ChevronLeft, ChevronRight, Redo2, Undo2, X } from "lucide-react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { Output } from "@/bindings/Output";
import { INSPECTOR_WIDTH } from "./CanvasView";
import { useEditor } from "./store";

/** An icon-only Button: `label` is both its accessible name and its tooltip. */
function IconButton({ label, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return (
    // Disabling the tooltip too closes one left open on a button that has just become disabled.
    <Tooltip disabled={props.disabled}>
      <TooltipTrigger render={<Button aria-label={label} {...props} />} />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function Toolbar() {
  const fileName = useEditor((s) => s.image?.fileName ?? "");
  const output = useEditor((s) => s.recipe?.output);
  const setOutput = useEditor((s) => s.setOutput);
  const canUndo = useStore(useEditor.temporal, (t) => t.pastStates.length > 0);
  const canRedo = useStore(useEditor.temporal, (t) => t.futureStates.length > 0);
  const { undo, redo } = useEditor.temporal.getState();
  const editing = useEditor((s) => s.phase === "editing");
  const revertToSuggestion = useEditor((s) => s.revertToSuggestion);

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b bg-card px-4">
      <span className="w-56 truncate text-sm text-muted-foreground" title={fileName}>
        {fileName}
      </span>
      <div className="flex-1" />
      <ToggleGroup
        variant="outline"
        size="sm"
        spacing={0}
        disabled={!output}
        value={output ? [output] : []}
        onValueChange={(v) => {
          const next = v[0] as Output | undefined;
          // Picking the active option again would deselect it; ignore that so one is always on.
          if (next) setOutput(next);
        }}
      >
        <ToggleGroupItem value="sticker" className="w-24">Sticker</ToggleGroupItem>
        <ToggleGroupItem value="packIcon" className="w-24">Pack Icon</ToggleGroupItem>
      </ToggleGroup>
      <div className="flex-1" />
      <IconButton variant="ghost" size="icon" label="Undo" disabled={!canUndo} onClick={() => undo()}>
        <Undo2 />
      </IconButton>
      <IconButton variant="ghost" size="icon" label="Redo" disabled={!canRedo} onClick={() => redo()}>
        <Redo2 />
      </IconButton>
      <Button variant="ghost" size="sm" disabled={!editing} onClick={revertToSuggestion}>
        Revert to Suggestion
      </Button>
      <span className="w-14 text-right text-sm tabular-nums text-muted-foreground" aria-label="View zoom">
        100%
      </span>
      <Button size="sm" className="w-20" disabled>
        Save…
      </Button>
    </header>
  );
}

/** Same height for every image; a still image shows the controls greyed out (spec 4.4). */
function FrameSection() {
  const count = useEditor((s) => s.image?.frameCount ?? 1);
  const frame = useEditor((s) => s.draftFrame ?? s.recipe?.frame ?? 0);
  const previewFrame = useEditor((s) => s.previewFrame);
  const setFrame = useEditor((s) => s.setFrame);
  const animated = count > 1;
  return (
    <>
      <div className="flex items-center gap-2">
        <IconButton variant="outline" size="icon-sm" label="Previous frame" disabled={frame === 0} onClick={() => setFrame(frame - 1)}>
          <ChevronLeft />
        </IconButton>
        <Slider
          aria-label="Frame"
          className="flex-1"
          min={0}
          max={Math.max(count - 1, 1)}
          value={[frame]}
          disabled={!animated}
          onValueChange={(v) => previewFrame(Array.isArray(v) ? v[0] : v)}
          onValueCommitted={(v) => setFrame(Array.isArray(v) ? v[0] : v)}
        />
        <IconButton variant="outline" size="icon-sm" label="Next frame" disabled={frame >= count - 1} onClick={() => setFrame(frame + 1)}>
          <ChevronRight />
        </IconButton>
        <span className={cn("w-20 text-right text-sm whitespace-nowrap tabular-nums", !animated && "text-muted-foreground")}>
          {frame + 1} of {count}
        </span>
      </div>
      <p className={cn("text-xs text-muted-foreground", !animated && "invisible")}>Saves as a still image</p>
    </>
  );
}

const SECTIONS = [
  { title: "Frame", Content: FrameSection },
  { title: "Canvas" },
  { title: "Size" },
  { title: "Enhance" },
  { title: "Position" },
  { title: "Tools" },
];

/**
 * Fixed width, laid over the right of the Canvas area so the Canvas never moves (spec 5.2, 5.4).
 * Hidden only while the Suggestion is shown; open the whole time after Manual or Adjust, with no close control.
 */
export function Inspector() {
  const open = useEditor((s) => s.phase === "editing");
  return (
    <aside
      style={{ width: INSPECTOR_WIDTH }}
      className={cn("absolute inset-y-0 right-0 flex flex-col overflow-y-auto border-l bg-card", !open && "invisible")}
      aria-hidden={!open}
    >
      {SECTIONS.map(({ title, Content }, i) => (
        <div key={title}>
          {i > 0 && <Separator />}
          <section className="flex min-h-16 flex-col gap-3 px-4 py-4">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
            {Content && <Content />}
          </section>
        </div>
      ))}
    </aside>
  );
}

/** One line, fixed height, always present, blank when idle (spec 5.3). */
function NoticeStrip() {
  const notice = useEditor((s) => s.notice);
  const setNotice = useEditor((s) => s.setNotice);
  return (
    <div className="flex h-8 min-w-0 flex-1 items-center gap-2 text-sm" role="status">
      {notice && (
        <>
          <span title={notice.text} className={cn("truncate", notice.kind === "error" ? "text-destructive" : "text-muted-foreground")}>{notice.text}</span>
          {notice.kind === "note" && (
            <IconButton variant="ghost" size="icon-xs" label="Dismiss" onClick={() => setNotice(null)}>
              <X />
            </IconButton>
          )}
        </>
      )}
    </div>
  );
}

export function SuggestionBar() {
  const startEditing = useEditor((s) => s.startEditing);
  const hasImage = useEditor((s) => s.recipe !== null);
  return (
    <footer className="flex h-14 shrink-0 items-center gap-3 border-t bg-card px-4">
      <NoticeStrip />
      <Button variant="outline" className="w-24" disabled={!hasImage} onClick={startEditing}>
        Manual
      </Button>
      <Button variant="outline" className="w-24" disabled={!hasImage} onClick={startEditing}>
        Adjust
      </Button>
      <Button className="w-24" disabled>
        Confirm
      </Button>
    </footer>
  );
}
