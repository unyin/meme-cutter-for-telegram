// The Save dialog (spec 9.1). Nothing in it changes size: the cards, the rows and the message area are fixed,
// and only their contents change.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { LoaderCircle } from "lucide-react";
import type { EncodedFile } from "@/bindings/EncodedFile";
import type { Format } from "@/bindings/Format";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Recipe } from "@/bindings/Recipe";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { overhang } from "./geometry";
import { canSave, type Card, cardDetail, cleanName, defaultName, FORMATS, kb, overhangWarning, saveFile } from "./save";
import { useEditor } from "./store";

function FormatCard({ format, label, card }: { format: Format; label: string; card: Card }) {
  const disabled = card !== undefined && !canSave(card);
  return (
    <Radio.Root
      value={format}
      disabled={disabled}
      aria-label={label}
      className="flex h-26 flex-1 basis-0 flex-col gap-1 rounded-lg border border-input p-3 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:border-primary data-checked:bg-primary/10 data-disabled:text-muted-foreground"
    >
      <span className="font-medium">{label}</span>
      {card === undefined ? (
        <span className="flex h-5 items-center" role="status" aria-label="Encoding">
          <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
        </span>
      ) : (
        <>
          {canSave(card) && <span className="h-5 tabular-nums">{kb(card.size)}</span>}
          <span className="line-clamp-3 text-xs text-muted-foreground" title={cardDetail(card, format)}>{cardDetail(card, format)}</span>
        </>
      )}
    </Radio.Root>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex h-8 items-center gap-2">
    <span className="w-14 shrink-0 text-xs text-muted-foreground">{label}</span>
    {children}
  </div>
);

/** Mounted anew each time the dialog opens. */
function SaveForm({ image, recipe, saving, setSaving }: { image: OpenedImage; recipe: Recipe; saving: boolean; setSaving: (saving: boolean) => void }) {
  const { closeSave, markSaved, setNotice } = useEditor.getState();
  const [cards, setCards] = useState<Partial<Record<Format, Card>>>({});
  const [picked, setPicked] = useState<Format>("webp");
  const [name, setName] = useState(() => defaultName(image.fileName));
  const [folder, setFolder] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let closed = false;
    for (const { format } of FORMATS) {
      const show = (card: Card) => {
        if (!closed) setCards((all) => ({ ...all, [format]: card }));
      };
      invoke<EncodedFile>("encode_file", { imageId: image.id, recipe, format }).then(show, (e) => show({ error: String(e) }));
    }
    invoke<string>("save_folder").then((f) => !closed && setFolder(f), (e) => !closed && setProblem(String(e)));
    return () => {
      closed = true;
    };
  }, [image, recipe]);

  // PNG picked while it was still being encoded, and then found too large: back to WebP.
  const pngFailed = cards.png !== undefined && !canSave(cards.png);
  const format = picked === "png" && pngFailed ? "webp" : picked;
  const card = cards[format];
  const fileName = name.trim();
  const ready = canSave(card) && fileName !== "" && folder !== null && !saving;

  const choose = async () => {
    try {
      const chosen = await openDialog({ directory: true, multiple: false, defaultPath: folder ?? undefined });
      if (!chosen) return;
      setFolder(chosen);
      setProblem(null);
    } catch (e) {
      setProblem(String(e));
    }
  };

  const save = async () => {
    // Once closed, the dialog is still on screen while it fades out, and can be clicked.
    if (!ready || !useEditor.getState().saveOpen) return;
    setSaving(true);
    setProblem(null);
    try {
      const outcome = await saveFile({ imageId: image.id, recipe, format, folder, name: fileName });
      if (outcome === "saved") {
        markSaved(recipe);
        closeSave();
        setNotice({ kind: "note", text: `Saved ${fileName}.${format} (${kb(card.size)})`, saved: true });
      } else if (outcome === "isSource") {
        setProblem("That is the original image, which is never overwritten. Change the name or the folder.");
      }
    } catch (e) {
      setProblem(String(e));
    } finally {
      setSaving(false);
    }
  };

  const message = problem ?? overhangWarning(overhang(image, recipe));
  return (
    <>
      <DialogTitle>{recipe.output === "sticker" ? "Save Sticker" : "Save Pack Icon"}</DialogTitle>
      <RadioGroup aria-label="Format" className="flex gap-3" value={format} onValueChange={(f) => setPicked(f as Format)}>
        {FORMATS.map((f) => (
          <FormatCard key={f.format} format={f.format} label={f.label} card={cards[f.format]} />
        ))}
      </RadioGroup>
      <div className="flex flex-col gap-2">
        <Row label="Name">
          <Input
            aria-label="File name"
            // Undo and Redo mean the typing (commands.ts).
            data-typing=""
            autoFocus
            spellCheck={false}
            autoComplete="off"
            value={name}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              setName(cleanName(e.target.value));
              setProblem(null);
            }}
            onKeyDown={(e) => {
              // While text is being composed (Japanese, say), Enter only accepts it. WebKit sends that Enter after
              // composition has ended, marked only by key code 229.
              if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              void save();
            }}
          />
          <span className="w-12 shrink-0 text-muted-foreground">.{format}</span>
        </Row>
        <Row label="Folder">
          <span className="min-w-0 flex-1 truncate" title={folder ?? undefined}>{folder}</span>
          <Button variant="outline" className="w-24" disabled={saving} onClick={() => void choose()}>
            Choose…
          </Button>
        </Row>
      </div>
      <p role="status" title={message ?? undefined} className={cn("line-clamp-2 h-10 text-sm", problem ? "text-destructive" : "text-amber-400")}>
        {message}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="outline" className="w-24" disabled={saving} onClick={closeSave}>
          Cancel
        </Button>
        <Button className="w-24" disabled={!ready} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </>
  );
}

export function SaveDialog() {
  const saveOpen = useEditor((s) => s.saveOpen);
  const image = useEditor((s) => s.image);
  const recipe = useEditor((s) => s.recipe);
  // What the dialog was opened for, so nothing in it changes while it fades out.
  const shown = useRef<{ image: OpenedImage; recipe: Recipe } | null>(null);
  if (saveOpen && image && recipe) shown.current = { image, recipe };
  // Held here so that Esc can't close the dialog while a file is being written.
  const [saving, setSaving] = useState(false);

  return (
    // Like a native dialog, it doesn't close on a click beside it.
    <Dialog open={saveOpen} disablePointerDismissal onOpenChange={(open) => !open && !saving && useEditor.getState().closeSave()}>
      {/* The one column may be narrower than its contents, so a long name or folder is cut, not the dialog stretched. */}
      <DialogContent showCloseButton={false} className="w-120 grid-cols-[minmax(0,1fr)] sm:max-w-none">
        {shown.current && <SaveForm {...shown.current} saving={saving} setSaving={setSaving} />}
      </DialogContent>
    </Dialog>
  );
}
