// The inspector (spec 5.4): one section per part of the Recipe. Nothing in it appears or disappears; what
// doesn't apply is disabled, so the layout is the same for every image.
import type { ReactNode } from "react";
import {
  CaretsToAxisDashedHorizontal, CaretsToAxisDashedVertical, ChevronLeft, ChevronRight, Crop, Crosshair, Lock, RotateCcw, RotateCw,
  Shrink, Square,
} from "lucide-react";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { Recipe } from "@/bindings/Recipe";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Toggle } from "@/components/ui/toggle";
import { cn } from "@/lib/utils";
import { INSPECTOR_WIDTH } from "./CanvasView";
import { turn } from "./commands";
import {
  canTrim, centred, drawnSize, type Edge, filled, fitted, MAX_SCALE, MIN_SCALE, overhang, shrunkToContent, type Side,
  squareCanvas, STICKER_SIDE, type Turn, uncropped, withCanvasSide, withDrawnSide, withScale, withTrim, withTypedPosition,
} from "./geometry";
import { IconButton } from "./IconButton";
import { FillIcon, FitIcon, SIDE_ICON } from "./icons";
import { NumberBox } from "./NumberBox";
import { shownRecipe, useEditor } from "./store";

type SectionProps = { image: OpenedImage; recipe: Recipe };

const first = (v: number | readonly number[]) => (typeof v === "number" ? v : v[0]);

const Row = ({ children }: { children: ReactNode }) => <div className="flex h-7 items-center gap-2">{children}</div>;
const RowLabel = ({ children }: { children: ReactNode }) => (
  <span className="flex w-14 items-center justify-between text-xs text-muted-foreground">{children}</span>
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
  // Only the frame changes, so every edit stays.
  const showing = (next: number) => (r: Recipe) => ({ ...r, frame: next });
  return (
    <>
      <Row>
        <IconButton variant="outline" size="icon-sm" label="Previous frame" disabled={frame === 0} onClick={() => commit(showing(frame - 1))}>
          <ChevronLeft />
        </IconButton>
        <Slider
          aria-label="Frame"
          className="flex-1"
          min={0}
          max={Math.max(count - 1, 1)}
          value={[frame]}
          disabled={!animated}
          onValueChange={(v) => preview(showing(first(v)))}
          onValueCommitted={commitDraft}
        />
        <IconButton variant="outline" size="icon-sm" label="Next frame" disabled={frame >= count - 1} onClick={() => commit(showing(frame + 1))}>
          <ChevronRight />
        </IconButton>
        <span className={cn("w-20 text-right text-sm whitespace-nowrap tabular-nums", !animated && "text-muted-foreground")}>
          {frame + 1} of {count}
        </span>
      </Row>
      <p className={cn("text-xs text-muted-foreground", !animated && "invisible")}>Saves as a still image</p>
    </>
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
            {sizing.label}
          </Button>
        </Row>
      ))}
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

/** Why Trim can't do anything, or what it does (spec 6.5). */
function trimNote(image: OpenedImage, recipe: Recipe): string {
  if (recipe.crop) return "Off while a crop is applied";
  if (!canTrim(image, recipe)) return "No transparent edges to trim";
  return "Cuts transparent edges";
}

function ToolsSection({ image, recipe }: SectionProps) {
  const cropBox = useEditor((s) => s.cropBox);
  const { commit, openCrop, applyCrop, cancelCrop } = useEditor.getState();
  const trimmable = !recipe.crop && canTrim(image, recipe);
  return (
    <>
      <Row>
        <Toggle
          variant="outline"
          size="sm"
          className="w-20 aria-pressed:border-primary"
          pressed={trimmable && recipe.trim}
          disabled={!trimmable || cropBox !== null}
          onPressedChange={(on) => commit((r) => withTrim(image, r, on))}
        >
          Trim
        </Toggle>
        <span className="text-xs text-muted-foreground">{trimNote(image, recipe)}</span>
      </Row>
      <Row>
        {cropBox ? (
          <>
            <Button size="sm" className="w-20" onClick={applyCrop}>Apply</Button>
            <Button size="sm" variant="outline" className="w-24" onClick={cancelCrop}>Cancel</Button>
            <span className="text-xs text-muted-foreground tabular-nums">{cropBox.width} × {cropBox.height} px</span>
          </>
        ) : (
          <>
            <Button size="sm" variant="outline" className="w-20" onClick={openCrop}><Crop />Crop…</Button>
            <Button size="sm" variant="outline" className="w-24" disabled={!recipe.crop} onClick={() => commit((r) => uncropped(image, r))}>
              Reset crop
            </Button>
          </>
        )}
      </Row>
      <Row>
        {TURNS.map(({ how, label, Icon }) => (
          <IconButton key={how} variant="outline" size="icon-sm" label={label} disabled={cropBox !== null} onClick={() => turn(how)}>
            <Icon />
          </IconButton>
        ))}
      </Row>
    </>
  );
}

const SECTIONS = [
  { title: "Frame", Content: FrameSection },
  { title: "Canvas", Content: CanvasSection },
  { title: "Size", Content: SizeSection },
  { title: "Enhance" },
  { title: "Position", Content: PositionSection },
  { title: "Tools", Content: ToolsSection },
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
      {SECTIONS.map(({ title, Content }, i) => {
        // The Crop tool is finished with its own buttons first; nothing else can change under its box.
        const paused = cropping && title !== "Tools";
        return (
          <div key={title} inert={paused} className={cn("transition-opacity", paused && "opacity-50")}>
            {i > 0 && <Separator />}
            <section className="flex min-h-16 flex-col gap-2 px-4 py-3">
              <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
              {Content && image && recipe && <Content image={image} recipe={recipe} />}
            </section>
          </div>
        );
      })}
    </aside>
  );
}
