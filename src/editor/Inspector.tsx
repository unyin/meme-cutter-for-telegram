// The inspector (spec 5.4): one section per part of the Recipe. Everything keeps its place: what doesn't apply is
// disabled, and a text that comes and goes fades in a space of its own, so the layout is the same for every image.
import { type ReactNode, useState } from "react";
import {
  CaretsToAxisDashedHorizontal, CaretsToAxisDashedVertical, ChevronLeft, ChevronRight, Crop, Crosshair, Lock, RotateCcw, RotateCw,
  Shrink, Square,
} from "lucide-react";
import type { EnhanceFactor } from "@/bindings/EnhanceFactor";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Recipe } from "@/bindings/Recipe";
import type { ToolAtWork } from "@/bindings/ToolAtWork";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { downloadModel } from "./availability";
import { INSPECTOR_WIDTH } from "./CanvasView";
import { turn } from "./commands";
import { enhanceTimes, FACTORS, MAX_FOR_TWO_PASSES, suggestedTimes, timesAllowed } from "./enhance";
import {
  centred, drawnSize, type Edge, filled, fitted, MAX_SCALE, MIN_SCALE, overhang, shrunkToContent, type Side, sourceRect, squareCanvas,
  STICKER_SIDE, trimNote, type Turn, uncropped, withCanvasSide, withDrawnSide, withFrame, withRemoveBackground, withScale, withTrim,
  withTypedPosition,
} from "./geometry";
import { IconButton } from "./IconButton";
import { FillIcon, FitIcon, SIDE_ICON } from "./icons";
import { NumberBox } from "./NumberBox";
import { Spinner } from "./Spinner";
import { shownRecipe, spinners, useEditor, withoutSubject } from "./store";
import { NO_SUBJECT } from "./tools";

type SectionProps = { image: OpenedImage; recipe: Recipe };

const first = (v: number | readonly number[]) => (typeof v === "number" ? v : v[0]);

const Row = ({ children }: { children: ReactNode }) => <div className="flex h-7 items-center gap-2">{children}</div>;
const RowLabel = ({ children }: { children: ReactNode }) => (
  <span className="flex w-14 items-center justify-between text-xs text-muted-foreground">{children}</span>
);

/**
 * A slider whose value takes a tool to apply: while it is dragged only the thumb and `readout` move, and the change
 * is made on release.
 */
function useLateSlider(value: number, onRelease: (v: number) => void | Promise<void>) {
  const [dragged, setDragged] = useState<number | null>(null);
  return {
    readout: dragged ?? value,
    onValueChange: (v: number | readonly number[]) => setDragged(first(v)),
    onValueCommitted: (v: number | readonly number[]) => void Promise.resolve(onRelease(first(v))).finally(() => setDragged(null)),
  };
}

type StripProps = { label: string; picked: number | null; undimmed?: boolean; children: ReactNode };

/** Joined buttons, one of them picked. `undimmed` leaves disabled ones as they are, for a strip of `faded` buttons. */
const Strip = ({ label, picked, undimmed = false, children }: StripProps) => (
  <ToggleGroup variant="outline" size="sm" spacing={0} className={cn("w-full flex-1", undimmed && "[&_button]:opacity-100!")} aria-label={label} value={picked === null ? [] : [String(picked)]}>
    {children}
  </ToggleGroup>
);

type StripButtonProps = { value: number; title?: string; faded?: boolean; disabled: boolean; onClick: () => void; children: ReactNode };

/** `faded` looks switched off: only the picked one's border stays as it is. */
const StripButton = ({ value, title, faded = false, disabled, onClick, children }: StripButtonProps) => (
  // The title is on a wrapper, because a disabled button shows none.
  <span className="group/strip -ml-px flex-1 first:ml-0" title={title}>
    <ToggleGroupItem
      value={String(value)}
      className={cn(
        "relative w-full rounded-none! border! group-first/strip:rounded-l-lg! group-last/strip:rounded-r-lg! aria-pressed:z-10",
        "aria-pressed:border-primary!",
        faded && "border-input/50! bg-transparent! text-foreground/50 hover:bg-muted!",
      )}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </ToggleGroupItem>
  </span>
);

/** `sizing` is the button beside the side's box in the Size section. */
const SIDES: { side: Side; label: string; sizing: { label: string; Icon: typeof FitIcon; apply: typeof fitted } }[] = [
  { side: "height", label: "Height", sizing: { label: "Fit", Icon: FitIcon, apply: fitted } },
  { side: "width", label: "Width", sizing: { label: "Fill", Icon: FillIcon, apply: filled } },
];

/** A still image shows the controls greyed out (spec 4.4). */
function FrameSection({ image, recipe }: SectionProps) {
  const { commit, preview, commitDraft } = useEditor.getState();
  const count = image.trimBoxes.length;
  const { frame } = recipe;
  const animated = count > 1;
  const showing = (next: number) => (r: Recipe) => withFrame(image, r, next);
  // With a tool on, every frame costs a run of it, so the picture waits for the release.
  const slow = recipe.enhance.on || recipe.removeBackground !== null;
  const late = useLateSlider(frame, (v) => commit(showing(v)));
  const shown = slow ? late.readout : frame;
  return (
    <Row>
      <IconButton variant="outline" size="icon-sm" label="Previous frame" disabled={frame === 0} onClick={() => commit(showing(frame - 1))}>
        <ChevronLeft />
      </IconButton>
      <Slider
        aria-label="Frame"
        className="flex-1"
        min={0}
        max={Math.max(count - 1, 1)}
        value={[shown]}
        disabled={!animated}
        onValueChange={slow ? late.onValueChange : (v) => preview(showing(first(v)))}
        onValueCommitted={slow ? late.onValueCommitted : commitDraft}
      />
      <IconButton variant="outline" size="icon-sm" label="Next frame" disabled={frame >= count - 1} onClick={() => commit(showing(frame + 1))}>
        <ChevronRight />
      </IconButton>
      <span
        title={animated ? "Saves as a still image" : undefined}
        className={cn("w-20 text-right text-sm whitespace-nowrap tabular-nums", !animated && "text-muted-foreground")}
      >
        {shown + 1} of {count}
      </span>
    </Row>
  );
}

function CanvasSection({ image, recipe }: SectionProps) {
  const lock = useEditor((s) => s.lock);
  const { commit, lockSide } = useEditor.getState();
  const fixed = recipe.output === "packIcon";
  const { width, height } = recipe.canvas;
  return (
    <>
      {SIDES.map(({ side, label }) => {
        const locked = !fixed && lock === side;
        const SideIcon = SIDE_ICON[side];
        return (
          <Row key={side}>
            <RowLabel>
              {label}
              <Lock className={cn("size-3 text-foreground transition-opacity", !locked && "opacity-0")} aria-hidden />
            </RowLabel>
            <NumberBox
              label={`Canvas ${side}`}
              className="w-24"
              suffix="px"
              value={recipe.canvas[side]}
              readOnly={locked}
              disabled={fixed}
              onCommit={(px) => commit((r) => withCanvasSide(image, r, side, px))}
            />
            <Toggle
              variant="outline"
              size="sm"
              className="w-19 aria-pressed:border-primary"
              aria-label={`Lock ${side} to 512 px`}
              pressed={locked}
              disabled={fixed}
              onPressedChange={() => lockSide(side)}
            >
              512
              <SideIcon />
            </Toggle>
          </Row>
        );
      })}
      <Row>
        <Button variant="outline" size="sm" disabled={fixed || (width === STICKER_SIDE && height === STICKER_SIDE)} onClick={() => commit((r) => squareCanvas(image, r))}>
          <Square />
          512×512
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="flex-1"
          disabled={!shrunkToContent(image, recipe, lock)}
          onClick={() => commit((r) => shrunkToContent(image, r, lock) ?? r)}
        >
          <Shrink />
          Shrink canvas to image
        </Button>
      </Row>
    </>
  );
}

function SizeSection({ image, recipe }: SectionProps) {
  const { commit, preview, commitDraft } = useEditor.getState();
  const { scalePercent } = recipe.placement;
  const drawn = drawnSize(image, recipe);
  return (
    <>
      <Row>
        <Slider
          aria-label="Scale"
          className="flex-1"
          min={MIN_SCALE}
          max={MAX_SCALE}
          step={0.1}
          largeStep={5}
          value={[scalePercent]}
          onValueChange={(v) => preview((r) => withScale(image, r, first(v)))}
          onValueCommitted={commitDraft}
        />
        <NumberBox
          label="Scale in percent"
          className="w-24"
          suffix="%"
          decimals={2}
          value={scalePercent}
          onCommit={(percent) => commit((r) => withScale(image, r, percent))}
        />
      </Row>
      {SIDES.map(({ side, label, sizing }) => (
        <Row key={side}>
          <RowLabel>{label}</RowLabel>
          <NumberBox
            label={`Drawn ${side}`}
            className="w-24"
            suffix="px"
            value={drawn[side]}
            onCommit={(px) => commit((r) => withDrawnSide(image, r, side, px))}
          />
          <Button variant="outline" size="sm" className="ml-auto w-24" onClick={() => commit((r) => sizing.apply(image, r))}>
            <sizing.Icon />
            {/* As wide as the wider label, so that the two icons stand exactly above each other. */}
            <span className="w-4.5 text-left">{sizing.label}</span>
          </Button>
        </Row>
      ))}
    </>
  );
}

/** The section's own title is its first row, with the switch beside it. */
function EnhanceSection({ image, recipe }: SectionProps) {
  const tools = useEditor((s) => s.tools);
  const { commit } = useEditor.getState();
  const { enhance, output } = recipe;
  const size = sourceRect(image, recipe);
  const suggested = suggestedTimes(size, output);
  const why = tools?.enhance ?? (suggested === null ? "Already large enough" : null);
  const off = tools === null || why !== null;
  const shown = suggested && enhanceTimes({ ...enhance, on: true }, size, output);
  const setEnhance = (next: { on: boolean; factor?: EnhanceFactor }) => {
    if (next.on && tools?.needsDownload) return void downloadModel();
    void commit((r) => ({ ...r, enhance: { ...r.enhance, ...next } }));
  };
  return (
    <>
      <div className="flex h-5 items-center gap-2">
        <TitleAtWork tool="enhance">Enhance</TitleAtWork>
        <span
          title={why ?? undefined}
          aria-hidden={why === null}
          className={cn(
            "flex-1 truncate text-right text-xs transition-[color,opacity]",
            tools?.enhance ? "text-muted-foreground" : "text-amber-400",
            why === null && "opacity-0",
          )}
        >
          {why ?? "Already large enough"}
        </span>
        <Switch aria-label="Enhance" checked={enhance.on && !off} disabled={off} onCheckedChange={(on) => setEnhance({ on })} />
      </div>
      <Strip label="Enhance factor" picked={shown || null}>
        {FACTORS.map(({ factor, times }) => {
          const tooBig = !timesAllowed(size, times);
          return (
            <StripButton
              key={factor}
              value={times}
              title={why ?? (tooBig ? `${times}× needs an image ${MAX_FOR_TWO_PASSES} px or smaller` : undefined)}
              faded={!enhance.on && !off}
              disabled={off || tooBig}
              onClick={() => setEnhance({ on: true, factor })}
            >
              {times}×
              <span className={cn("absolute top-1 right-1 size-1.5 rounded-full bg-primary transition-opacity", times !== suggested && "opacity-0")} title={times === suggested ? "Suggested" : undefined} />
            </StripButton>
          );
        })}
      </Strip>
    </>
  );
}

const OVERHANG: { edge: Edge; letter: string }[] = [
  { edge: "top", letter: "T" },
  { edge: "right", letter: "R" },
  { edge: "bottom", letter: "B" },
  { edge: "left", letter: "L" },
];

function PositionSection({ image, recipe }: SectionProps) {
  const { commit } = useEditor.getState();
  const { x, y } = recipe.placement;
  const past = overhang(image, recipe);
  return (
    <>
      <Row>
        <span className="text-xs text-muted-foreground">X</span>
        <NumberBox label="X" className="w-20" suffix="px" value={x} onCommit={(v) => commit((r) => withTypedPosition(image, r, "width", v))} />
        <span className="text-xs text-muted-foreground">Y</span>
        <NumberBox label="Y" className="w-20" suffix="px" value={y} onCommit={(v) => commit((r) => withTypedPosition(image, r, "height", v))} />
        <Button variant="outline" size="sm" className="ml-auto" onClick={() => commit((r) => centred(image, r))}>
          <Crosshair />
          Center
        </Button>
      </Row>
      <Row>
        <RowLabel>Overhang</RowLabel>
        {OVERHANG.map(({ edge, letter }) => (
          <span
            key={edge}
            title={`${past[edge]} px past the Canvas's ${edge} edge`}
            className={cn("w-13 text-xs tabular-nums", past[edge] > 0 ? "text-amber-400" : "text-muted-foreground")}
          >
            {letter} {past[edge]}
          </span>
        ))}
      </Row>
    </>
  );
}

const TURNS: { how: Turn; label: string; Icon: typeof RotateCw }[] = [
  { how: "left", label: "Rotate left", Icon: RotateCcw },
  { how: "right", label: "Rotate right", Icon: RotateCw },
  // The icons are named after their dashed line, which is the mirror: a left-right flip has a vertical one.
  { how: "flipHorizontal", label: "Flip horizontal", Icon: CaretsToAxisDashedVertical },
  { how: "flipVertical", label: "Flip vertical", Icon: CaretsToAxisDashedHorizontal },
];

/** Pixels taken off the cut-out's outline (spec 6.7). */
const EDGES = [0, 1, 2, 3];

function RemoveBackgroundRows({ image, recipe }: SectionProps) {
  const tools = useEditor((s) => s.tools);
  const cutOut = useEditor((s) => s.cutOut);
  const cropping = useEditor((s) => s.cropBox !== null);
  const { commit, setCutOut } = useEditor.getState();
  const on = recipe.removeBackground !== null;
  const why = tools?.removeBackground ?? undefined;
  const off = tools === null || why !== undefined || cropping;
  return (
    <>
      <Row>
        <span title={why}>
          <Toggle
            variant="outline"
            size="sm"
            className="w-38 aria-pressed:border-primary"
            pressed={on}
            disabled={off}
            onPressedChange={(pressed) => commit((r) => withRemoveBackground(image, r, pressed ? cutOut : null))}
          >
            Remove background
          </Toggle>
        </span>
        <label className="flex items-center gap-2 text-xs" title="Keeps captions when the background is removed">
          <Checkbox checked={cutOut.keepText} disabled={off} onCheckedChange={(keepText) => setCutOut({ keepText })} />
          Keep text
        </label>
      </Row>
      <Row>
        <RowLabel>Edge</RowLabel>
        <Strip label="Edge" picked={cutOut.edge} undimmed={!off}>
          {EDGES.map((px) => (
            <StripButton key={px} value={px} faded={!on && !off} disabled={off || !on} onClick={() => setCutOut({ edge: px })}>
              {px} px
            </StripButton>
          ))}
        </Strip>
      </Row>
    </>
  );
}

function ToolsSection({ image, recipe }: SectionProps) {
  const cropBox = useEditor((s) => s.cropBox);
  const uncut = useEditor(withoutSubject) && cropBox === null;
  const { commit, openCrop, applyCrop, cancelCrop } = useEditor.getState();
  const note = trimNote(image, recipe);
  const trimmable = note === "";
  // The last box there was, whose size stays while its text fades out.
  const [sized, setSized] = useState(cropBox);
  if (cropBox && cropBox !== sized) setSized(cropBox);
  // The last note there was, likewise.
  const [noted, setNoted] = useState(note);
  if (note && note !== noted) setNoted(note);
  return (
    <>
      <div className="flex justify-between">
        <TitleAtWork tool="removeBackground">Tools</TitleAtWork>
        {/* One place for both: a crop box is only up while nothing can be cut out. */}
        <span className="relative text-right text-xs leading-4">
          <span role="status" aria-hidden={!uncut} className={cn("text-amber-400 transition-opacity", !uncut && "opacity-0")}>{NO_SUBJECT}</span>
          <span aria-hidden={!cropBox} className={cn("absolute right-0 whitespace-nowrap text-muted-foreground tabular-nums transition-opacity", !cropBox && "opacity-0")}>
            {sized && `${sized.width} × ${sized.height} px`}
          </span>
        </span>
      </div>
      <Row>
        <Toggle
          variant="outline"
          size="sm"
          className="w-38 aria-pressed:border-primary"
          pressed={trimmable && recipe.trim}
          disabled={!trimmable || cropBox !== null}
          onPressedChange={(on) => commit((r) => withTrim(image, r, on))}
        >
          Trim transparency
        </Toggle>
        <span aria-hidden={!note} className={cn("text-xs text-muted-foreground transition-opacity", !note && "opacity-0")}>
          {note || noted}
        </span>
      </Row>
      <RemoveBackgroundRows image={image} recipe={recipe} />
      <div className="flex h-7 items-center gap-1.5">
        {cropBox ? (
          <>
            <Button size="sm" className="w-18" onClick={applyCrop}>Apply</Button>
            <Button size="sm" variant="outline" className="w-16" onClick={cancelCrop}>Cancel</Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="outline" className="w-18" onClick={openCrop}><Crop />Crop…</Button>
            <Button size="sm" variant="outline" className="w-16" aria-label="Reset crop" title="Reset crop" disabled={!recipe.crop} onClick={() => commit((r) => uncropped(image, r))}>
              Reset
            </Button>
          </>
        )}
        <span className="flex-1" />
        {TURNS.map(({ how, label, Icon }) => (
          <IconButton key={how} variant="outline" size="icon-sm" label={label} disabled={cropBox !== null} onClick={() => turn(how)}>
            <Icon />
          </IconButton>
        ))}
      </div>
    </>
  );
}

const SectionTitle = ({ children }: { children: ReactNode }) => (
  <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{children}</h3>
);

/** A tool's section title, with the spinner beside it while that tool is at work (TKT-59). */
function TitleAtWork({ tool, children }: { tool: ToolAtWork; children: ReactNode }) {
  const on = useEditor((s) => spinners(s).title === tool);
  return (
    <span className="flex items-center gap-1.5">
      <SectionTitle>{children}</SectionTitle>
      <Spinner on={on} className="size-3" />
    </span>
  );
}

const SECTIONS: { title: string; Content: (props: SectionProps) => ReactNode; ownTitle?: boolean }[] = [
  { title: "Frame", Content: FrameSection },
  { title: "Canvas", Content: CanvasSection },
  { title: "Size", Content: SizeSection },
  { title: "Enhance", Content: EnhanceSection, ownTitle: true },
  { title: "Position", Content: PositionSection },
  { title: "Tools", Content: ToolsSection, ownTitle: true },
];

/**
 * Fixed width, laid over the right of the Canvas area so the Canvas never moves (spec 5.2, 5.4).
 * Hidden only while the Suggestion is shown; open the whole time after Manual or Adjust, with no close control.
 */
export function Inspector() {
  const open = useEditor((s) => s.phase === "editing");
  const cropping = useEditor((s) => s.cropBox !== null);
  const image = useEditor((s) => s.image);
  const recipe = useEditor(shownRecipe);
  return (
    <aside
      style={{ width: INSPECTOR_WIDTH }}
      className={cn("absolute inset-y-0 right-0 flex flex-col overflow-y-auto border-l bg-card transition-[opacity,visibility]", !open && "invisible opacity-0")}
      inert={!open}
    >
      {SECTIONS.map(({ title, Content, ownTitle }, i) => {
        // The Crop tool is finished with its own buttons first; nothing else can change under its box.
        const paused = cropping && title !== "Tools";
        return (
          <div key={title} inert={paused} className={cn("transition-opacity", paused && "opacity-50")}>
            {i > 0 && <Separator />}
            <section className="flex flex-col gap-1.5 px-4 py-2">
              {!(ownTitle && image && recipe) && <SectionTitle>{title}</SectionTitle>}
              {/* Anew for every image: nothing a control was holding for the last one, a slider's late value
                  above all, carries over. */}
              {image && recipe && <Content key={image.id} image={image} recipe={recipe} />}
            </section>
          </div>
        );
      })}
    </aside>
  );
}
