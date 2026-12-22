// Layout A shell (spec 5): top toolbar and bottom Suggestion bar with the notice strip.
// Every element that updates has a fixed size; only its contents change.
import { Redo2, Undo2, X } from "lucide-react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import type { Output } from "@/bindings/Output";
import { IconButton } from "./IconButton";
import { currentView, useEditor } from "./store";

export function Toolbar() {
  const fileName = useEditor((s) => s.image?.fileName ?? "");
  const output = useEditor((s) => s.recipe?.output);
  const setOutput = useEditor((s) => s.setOutput);
  const canUndo = useStore(useEditor.temporal, (t) => t.pastStates.length > 0);
  const canRedo = useStore(useEditor.temporal, (t) => t.futureStates.length > 0);
  const cropping = useEditor((s) => s.cropBox !== null);
  const zoom = useEditor((s) => currentView(s)?.zoom ?? 1);
  const { undo, redo } = useEditor.getState();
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
        disabled={!output || cropping}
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
      <IconButton variant="ghost" size="icon" label="Undo" disabled={!canUndo || cropping} onClick={undo}>
        <Undo2 />
      </IconButton>
      <IconButton variant="ghost" size="icon" label="Redo" disabled={!canRedo || cropping} onClick={redo}>
        <Redo2 />
      </IconButton>
      <Button variant="ghost" size="sm" disabled={!editing || cropping} onClick={revertToSuggestion}>
        Revert to Suggestion
      </Button>
      <span className="w-14 text-right text-sm tabular-nums text-muted-foreground" aria-label="View zoom">
        {Math.round(zoom * 100)}%
      </span>
      <Button size="sm" className="w-20" disabled>
        Save…
      </Button>
    </header>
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
  const { manual, adjust } = useEditor.getState();
  const disabled = useEditor((s) => s.recipe === null || s.cropBox !== null);
  return (
    <footer className="flex h-14 shrink-0 items-center gap-3 border-t bg-card px-4">
      <NoticeStrip />
      <Button variant="outline" className="w-24" disabled={disabled} onClick={manual}>
        Manual
      </Button>
      <Button variant="outline" className="w-24" disabled={disabled} onClick={adjust}>
        Adjust
      </Button>
      <Button className="w-24" disabled>
        Confirm
      </Button>
    </footer>
  );
}
