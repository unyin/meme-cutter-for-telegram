// Layout A shell (spec 5): top toolbar, bottom Suggestion bar with the notice strip, right inspector.
// Every element that updates has a fixed size; only its contents change.
import { Redo2, Undo2, X } from "lucide-react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import type { Output } from "@/bindings/Output";
import { INSPECTOR_WIDTH } from "./CanvasView";
import { useEditor } from "./store";

const CANVAS_FOR: Record<Output, { width: number; height: number }> = {
  sticker: { width: 512, height: 512 },
  packIcon: { width: 100, height: 100 },
};

export function Toolbar() {
  const fileName = useEditor((s) => s.image?.fileName ?? "");
  const output = useEditor((s) => s.recipe?.output);
  const commit = useEditor((s) => s.commit);
  const canUndo = useStore(useEditor.temporal, (t) => t.pastStates.length > 0);
  const canRedo = useStore(useEditor.temporal, (t) => t.futureStates.length > 0);
  const { undo, redo } = useEditor.temporal.getState();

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
        value={output ? [output] : []}
        onValueChange={(v) => {
          const next = v[0] as Output | undefined;
          // Picking the active option again would deselect it; ignore that so one is always on.
          if (next && next !== output) commit((r) => ({ ...r, output: next, canvas: CANVAS_FOR[next] }));
        }}
      >
        <ToggleGroupItem value="sticker" className="w-24">Sticker</ToggleGroupItem>
        <ToggleGroupItem value="packIcon" className="w-24">Pack Icon</ToggleGroupItem>
      </ToggleGroup>
      <div className="flex-1" />
      <Button variant="ghost" size="icon" aria-label="Undo" disabled={!canUndo} onClick={() => undo()}>
        <Undo2 />
      </Button>
      <Button variant="ghost" size="icon" aria-label="Redo" disabled={!canRedo} onClick={() => redo()}>
        <Redo2 />
      </Button>
      <Button variant="ghost" size="sm" disabled>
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

const SECTIONS = ["Frame", "Canvas", "Size", "Enhance", "Position", "Tools"];

/** Fixed width, laid over the right of the Canvas area so the Canvas never moves (spec 5.2, 5.4). */
export function Inspector() {
  const open = useEditor((s) => s.inspectorOpen);
  const setOpen = useEditor((s) => s.setInspectorOpen);
  return (
    <aside
      style={{ width: INSPECTOR_WIDTH }}
      className={cn("absolute inset-y-0 right-0 flex flex-col overflow-y-auto border-l bg-card", !open && "invisible")}
      aria-hidden={!open}
    >
      <div className="flex h-10 shrink-0 items-center justify-end px-2">
        <Button variant="ghost" size="icon-sm" aria-label="Close inspector" onClick={() => setOpen(false)}>
          <X />
        </Button>
      </div>
      {SECTIONS.map((title, i) => (
        <div key={title}>
          {i > 0 && <Separator />}
          <section className="flex min-h-16 flex-col gap-3 px-4 py-4">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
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
          <span className={cn("truncate", notice.kind === "error" ? "text-destructive" : "text-muted-foreground")}>{notice.text}</span>
          {notice.kind === "note" && (
            <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={() => setNotice(null)}>
              <X />
            </Button>
          )}
        </>
      )}
    </div>
  );
}

export function SuggestionBar() {
  const setOpen = useEditor((s) => s.setInspectorOpen);
  const hasImage = useEditor((s) => s.recipe !== null);
  return (
    <footer className="flex h-14 shrink-0 items-center gap-3 border-t bg-card px-4">
      <NoticeStrip />
      <Button variant="outline" className="w-24" disabled={!hasImage} onClick={() => setOpen(true)}>
        Manual
      </Button>
      <Button variant="outline" className="w-24" disabled={!hasImage} onClick={() => setOpen(true)}>
        Adjust
      </Button>
      <Button className="w-24" disabled>
        Confirm
      </Button>
    </footer>
  );
}
