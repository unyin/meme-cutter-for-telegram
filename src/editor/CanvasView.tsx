// The Canvas area (spec 5.2, 13.3). Konva only places Rust's bitmap: whole-pixel positions, smoothing
// off, so at 100% view zoom the preview is the export. The Stage always spans the whole middle and the
// Canvas is centred in the part left of the inspector, so opening or closing the inspector moves nothing.
import { type PointerEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import Konva from "konva";
import { Layer, Line, Stage } from "react-konva";
import type { OpenedImage } from "@/bindings/OpenedImage";
import type { PixelRect } from "@/bindings/PixelRect";
import type { Recipe } from "@/bindings/Recipe";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Artwork } from "./Artwork";
import { CropTool } from "./CropTool";
import { Draggable, type Drag } from "./Draggable";
import { axisOf, drawnRect, type Edge, placedAt, type Side, sideOf, STICKER_SIDE, withDraggedEdge } from "./geometry";
import { openWithDialog } from "./import";
import { pixelKey, renderRecipe, renderTarget, shapeKey } from "./pixels";
import { useScroll } from "./scroll";
import { NO_GUIDES, snapContent, snapEdge } from "./snap";
import { Spinner } from "./Spinner";
import { cropOnScreen, shownRecipe, spinners, useEditor } from "./store";
import { canvasOrigin, type Drawn, fitView, keepContentStill, pan, type View } from "./view";

export const INSPECTOR_WIDTH = 320;
// The same as --primary in src/index.css; Konva can't read CSS variables.
const ACCENT = "#3390ec";
const GUIDE = "#ff2d95";

// The middle button pans the view, so it must not drag anything.
Konva.dragButtons = [0];

/** A bitmap from Rust, with the keys it answers to. */
type Rendered = { shape: string; pixels: string; bitmap: HTMLCanvasElement };

/**
 * What is on screen: the bitmap, the Recipe that places it, where the content lies on the Canvas, and the
 * `editing` and `lock` that say which handles it has.
 */
type Shown = { imageId: number; bitmap: HTMLCanvasElement; recipe: Recipe; content: PixelRect; exact: boolean; editing: boolean; lock: Side };

/**
 * What to draw for `wanted`; `exact` says the bitmap's pixels are that Recipe's. When only the Scale differs,
 * the last bitmap is stretched at once and the new pixels replace it when they arrive (spec 6.2). Otherwise,
 * until they arrive, what was last on screen stays as it was, so everything changes in one go: no flicker,
 * no jump back, and never one image at another's size. `editing` and `lock` are kept with it, so the handles
 * change together with the image.
 */
function useBitmap(image: OpenedImage | null, committed: Recipe | null, wanted: Recipe | null): Shown | null {
  const endApply = useEditor((s) => s.endApply);
  const setNotice = useEditor((s) => s.setNotice);
  const editing = useEditor((s) => s.phase === "editing");
  const lock = useEditor((s) => s.lock);
  const [rendered, setRendered] = useState<Rendered | null>(null);
  const last = useRef<Shown | null>(null);

  const target = image && committed && wanted && renderTarget(image, committed, wanted);
  const key = image && target && pixelKey(image, target);
  const needed = key === rendered?.pixels ? null : key;
  useEffect(() => {
    if (!image || !target || !needed) return;
    let live = true;
    renderRecipe(image.id, target)
      .then((bitmap) => live && bitmap && setRendered({ shape: shapeKey(image, target), pixels: needed, bitmap }))
      .catch((e) => {
        setNotice({ kind: "error", text: String(e) });
        // No new pixels are coming, so an applied Crop box must not wait for them.
        if (live) endApply();
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-render only when pixels change
  }, [needed]);

  let shown: Shown | null = null;
  if (image && wanted && rendered) {
    const exact = rendered.pixels === pixelKey(image, wanted);
    if (exact || rendered.shape === shapeKey(image, wanted)) {
      const { bitmap } = rendered;
      const { x, y } = wanted.placement;
      const content = exact ? { x, y, width: bitmap.width, height: bitmap.height } : drawnRect(image, wanted);
      shown = { imageId: image.id, bitmap, recipe: wanted, content, exact, editing, lock };
    } else if (last.current) {
      // Kept whole, rectangle too: the current image may be another one by now.
      shown = { ...last.current, exact: false };
    }
  }
  useLayoutEffect(() => {
    last.current = shown;
  });
  return shown;
}

/** Keeps `viewport` in the store equal to the area's part left of the inspector. */
function useAreaSize(area: RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const setViewport = useEditor((s) => s.setViewport);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const [width, height] = [Math.floor(entry.contentRect.width), Math.floor(entry.contentRect.height)];
      setSize({ width, height });
      setViewport({ width: width - INSPECTOR_WIDTH, height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [area, setViewport]);
  return size;
}

/**
 * `subject` names the image and output on screen. Another one starts at Fit (spec 5.2); any other new Canvas
 * size leaves the content where it is on screen (the whole-UI rule in spec 5).
 */
function useStillContent(subject: string | null, drawn: Drawn | null, view: View | null) {
  const last = useRef<{ subject: string | null; drawn: Drawn; view: View } | null>(null);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = drawn && view && { subject, drawn, view };
    if (!before || !drawn || !view) return;
    const { setView, zoomToFit } = useEditor.getState();
    if (before.subject !== subject) return zoomToFit();
    const [a, b] = [before.drawn.canvas, drawn.canvas];
    if (a.width !== b.width || a.height !== b.height) {
      const kept = keepContentStill(before.view, before.drawn, drawn);
      last.current = { subject, drawn, view: kept };
      setView(() => kept);
    }
  });
}

/**
 * A press anywhere on the Canvas area takes focus off a control, and a middle-button drag pans the view. The
 * press is caught on the way down, so the crop box can keep other buttons from the library.
 */
const areaPointer = {
  onPointerDownCapture: (e: PointerEvent<HTMLElement>) => {
    // Arrow keys nudge again once the Canvas has been clicked.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (e.button !== 1) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
  },
  onPointerMove: (e: PointerEvent<HTMLElement>) => {
    if (e.buttons & 4) useEditor.getState().userView((v) => pan(v, e.movementX, e.movementY));
  },
};

/** Over the middle of the Canvas, which is centred left of the inspector whether that shows or not. */
function Middle({ className, children }: { className: string; children: ReactNode }) {
  return (
    <div style={{ right: INSPECTOR_WIDTH }} className={cn("absolute inset-y-0 left-0 flex items-center justify-center", className)}>
      {children}
    </div>
  );
}

export function CanvasView() {
  const area = useRef<HTMLDivElement>(null);
  const { width, height } = useAreaSize(area);
  useScroll(area);
  const image = useEditor((s) => s.image);
  const wanted = useEditor(shownRecipe);
  const committed = useEditor((s) => s.recipe);
  // The prompt makes way for the load spinner, which stands where it does (TKT-59).
  const loadSpinner = useEditor((s) => spinners(s).canvas);
  const cropBox = useEditor((s) => s.cropBox);
  const appliedBox = useEditor((s) => s.appliedBox);
  const savedView = useEditor((s) => s.view);
  const viewport = useEditor((s) => s.viewport);
  const snapDistance = useEditor((s) => s.settings.snapDistance);
  const { preview, commitDraft } = useEditor.getState();
  const [guides, setGuides] = useState(NO_GUIDES);

  const shown = useBitmap(image, committed, wanted);
  const recipe = shown?.recipe ?? null;
  const content = shown?.content ?? null;
  const pixelsCurrent = shown?.exact ?? false;
  const crop = cropOnScreen(cropBox, appliedBox, pixelsCurrent);
  // Once the cropped pixels are up, the applied box is done with: a later render must not bring it back.
  useLayoutEffect(() => {
    if (appliedBox && pixelsCurrent) useEditor.getState().endApply();
  }, [appliedBox, pixelsCurrent]);
  const canvas = recipe?.canvas ?? null;
  const view = canvas && viewport.height > 0 ? (savedView ?? fitView(viewport, canvas)) : null;
  const drawn = canvas && content && { canvas, centre: { x: content.x + content.width / 2, y: content.y + content.height / 2 } };
  useStillContent(shown && `${shown.imageId} ${shown.recipe.output}`, drawn, view);

  const endDrag = () => {
    setGuides(NO_GUIDES);
    commitDraft();
  };

  const moveContent = ({ dx, dy, shift, alt }: Drag) => {
    if (!committed || !content || !view) return;
    const { x, y } = committed.placement;
    const at = { ...content, x: x + dx, y: y + dy };
    const snapped = snapContent(at, committed.canvas, { shift, alt }, snapDistance / view.zoom);
    setGuides(snapped.guides);
    preview((r) => placedAt(r, snapped.x, snapped.y));
  };

  const moveEdge = (edge: Edge, { dx, dy, shift }: Drag) => {
    if (!committed || !content || !view) return;
    // Everything is measured on the Canvas as it was when the drag began.
    const side = sideOf(edge);
    const size = committed.canvas[side];
    const from = committed.placement[axisOf(side)];
    const atStart = edge === "left" || edge === "top";
    const { at, snapped } = snapEdge(
      (atStart ? 0 : size) + (side === "width" ? dx : dy),
      [from, from + content[side]],
      // Where this edge can be with a side of 1 to 512.
      atStart ? [size - STICKER_SIDE, size - 1] : [1, STICKER_SIDE],
      shift,
      snapDistance / view.zoom,
    );
    const next = withDraggedEdge(committed, edge, atStart ? size - at : at);
    const line = atStart ? 0 : next.canvas[side];
    setGuides(snapped ? { ...NO_GUIDES, [axisOf(side)]: [line] } : NO_GUIDES);
    preview(() => next);
  };

  const origin = view && canvas && canvasOrigin(view, viewport, canvas);
  const edges: Edge[] = shown?.lock === "width" ? ["top", "bottom"] : ["left", "right"];

  return (
    // `clip`, not `hidden`: focusing a crop handle that hangs outside must not scroll the area.
    <div ref={area} className="absolute inset-0 overflow-clip" {...areaPointer}>
      {shown && recipe && canvas && content && view && origin && (
        <>
          <Stage width={width} height={height} x={origin.x} y={origin.y} scaleX={view.zoom} scaleY={view.zoom}>
            {/* Hard pixels above 100% (spec 5.2), unless the bitmap really is drawn at another size. */}
            <Layer imageSmoothingEnabled={view.zoom < 1 || content.width !== shown.bitmap.width || content.height !== shown.bitmap.height} listening={false}>
              <Artwork canvas={canvas} content={content} bitmap={shown.bitmap} cropping={crop !== null} showOverhang={shown.editing} zoom={view.zoom} />
            </Layer>
            {/* Dead while an older state is still on screen: a drag would act on the new Recipe, not the one shown. */}
            <Layer listening={recipe === wanted}>
              {shown.editing && !crop && (
                <Draggable {...content} zoom={view.zoom} cursor="move" fill="transparent" onMove={moveContent} onEnd={endDrag} />
              )}
              {shown.editing && !crop && recipe.output === "sticker" && edges.map((edge) => {
                const across = sideOf(edge) === "height";
                const [w, h] = (across ? [44, 8] : [8, 44]).map((v) => v / view.zoom);
                return (
                  <Draggable
                    key={edge}
                    x={(edge === "left" ? 0 : edge === "right" ? canvas.width : canvas.width / 2) - w / 2}
                    y={(edge === "top" ? 0 : edge === "bottom" ? canvas.height : canvas.height / 2) - h / 2}
                    width={w}
                    height={h}
                    cornerRadius={4 / view.zoom}
                    fill="white"
                    stroke={ACCENT}
                    strokeWidth={1.5}
                    strokeScaleEnabled={false}
                    hitStrokeWidth={8 / view.zoom}
                    zoom={view.zoom}
                    cursor={across ? "ns-resize" : "ew-resize"}
                    onMove={(drag) => moveEdge(edge, drag)}
                    onEnd={endDrag}
                  />
                );
              })}
              {guides.x.map((x) => (
                <Line key={`x${x}`} points={[x, -20 / view.zoom, x, canvas.height + 20 / view.zoom]} stroke={GUIDE} strokeWidth={1} strokeScaleEnabled={false} listening={false} />
              ))}
              {guides.y.map((y) => (
                <Line key={`y${y}`} points={[-20 / view.zoom, y, canvas.width + 20 / view.zoom, y]} stroke={GUIDE} strokeWidth={1} strokeScaleEnabled={false} listening={false} />
              ))}
            </Layer>
          </Stage>
        {crop && <CropTool {...crop} content={content} zoom={view.zoom} origin={origin} />}
        </>
      )}
      {!committed && (
        <Middle className={cn("flex-col gap-4 text-sm text-muted-foreground transition-[opacity,visibility]", loadSpinner && "invisible opacity-0")}>
          <p>Drop a meme here, or paste one</p>
          <Button variant="outline" onClick={openWithDialog}>Open…</Button>
        </Middle>
      )}
      {/* Last, to lie over the Stage and the prompt; on a disc so that it shows on any picture. */}
      <Middle className="pointer-events-none">
        <div className={cn("rounded-full bg-card/85 p-3 shadow-lg transition-[opacity,visibility]", !loadSpinner && "invisible opacity-0")}>
          <Spinner on className="size-8" />
        </div>
      </Middle>
    </div>
  );
}
