// Layout A shell (spec 5): top toolbar and bottom Suggestion bar with the notice strip.
// Every element that updates has a fixed size; only its contents change.
import { Redo2, Undo2, X, ZoomIn, ZoomOut } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import type { Output } from "@/bindings/Output";
import { save, zoomActual, zoomStep } from "./commands";
import { IconButton } from "./IconButton";
import { ZoomActualIcon } from "./icons";
import { isMac } from "./scroll";
import { Spinner } from "./Spinner";
import { currentView, noticeLine, spinners, useEditor } from "./store";
import { MAX_ZOOM, MIN_ZOOM } from "./view";

export function Toolbar() {
  const fileName = useEditor((s) => s.image?.fileName ?? "");
  const output = useEditor((s) => s.recipe?.output);
  const setOutput = useEditor((s) => s.setOutput);
  const canUndo = useStore(useEditor.temporal, (t) => t.pastStates.length > 0);
  const canRedo = useStore(useEditor.temporal, (t) => t.futureStates.length > 0);
  const cropping = useEditor((s) => s.cropBox !== null);
  const zoom = useEditor((s) => currentView(s)?.zoom ?? 1);
  const { undo, redo } = useEditor.getState();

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
      <div className="ml-3 flex">
        <IconButton variant="ghost" size="icon" label="Zoom out" disabled={!output || zoom <= MIN_ZOOM} onClick={() => zoomStep("out")}>
          <ZoomOut />
        </IconButton>
        <IconButton variant="ghost" size="icon" label="Actual size" disabled={!output} onClick={zoomActual}>
          <ZoomActualIcon />
        </IconButton>
        <IconButton variant="ghost" size="icon" label="Zoom in" disabled={!output || zoom >= MAX_ZOOM} onClick={() => zoomStep("in")}>
          <ZoomIn />
        </IconButton>
      </div>
      <span className="w-14 text-right text-sm tabular-nums text-muted-foreground" aria-label="View zoom">
        {Math.round(zoom * 100)}%
      </span>
      <Button size="sm" className="w-20" disabled={!output || cropping} onClick={save}>
        Save…
      </Button>
    </header>
  );
}

/** One line, fixed height, always present, blank when idle (spec 5.3). */
function NoticeStrip() {
  const { text, kind, dismissable, saved } = useEditor(useShallow(noticeLine));
  const spinning = useEditor((s) => spinners(s).strip);
  const { dismissNotes, setNotice } = useEditor.getState();
  const showSaved = () => invoke("show_saved_file").catch((e) => setNotice({ kind: "error", text: String(e) }));
  return (
    <div className="flex h-8 min-w-0 flex-1 items-center gap-2 text-sm" role="status">
      <Spinner on={spinning} className="size-4" />
      {text && (
        <span title={text} className={cn("truncate tabular-nums", kind === "error" ? "text-destructive" : "text-muted-foreground")}>{text}</span>
      )}
      {saved && (
        <Button variant="link" size="sm" className="px-0" onClick={showSaved}>
          {isMac ? "Show in Finder" : "Show in folder"}
        </Button>
      )}
      {dismissable && (
        <IconButton variant="ghost" size="icon-xs" label="Dismiss" onClick={dismissNotes}>
          <X />
        </IconButton>
      )}
    </div>
  );
}

export function SuggestionBar() {
  const { manual, adjust, revertToSuggestion } = useEditor.getState();
  const disabled = useEditor((s) => s.recipe === null || s.cropBox !== null);
  const editing = useEditor((s) => s.phase === "editing");
  return (
    <footer className="flex h-14 shrink-0 items-center gap-3 border-t bg-card px-4">
      <NoticeStrip />
      <Button variant="outline" className="w-24" disabled={disabled} onClick={manual}>
        Manual
      </Button>
      <Button variant="outline" className="w-24" disabled={disabled} onClick={adjust}>
        Adjust
      </Button>
      <Button variant="outline" disabled={disabled || !editing} onClick={revertToSuggestion}>
        Revert to Suggestion
      </Button>
    </footer>
  );
}
