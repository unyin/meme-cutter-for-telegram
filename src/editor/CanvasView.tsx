// The Canvas area (spec 5.2, 13.3). Konva only places Rust's bitmap: whole-pixel positions, smoothing
// off, so at 100% view zoom the preview is the export. The Stage always spans the whole middle and the
// Canvas is centred in the part left of the inspector, so opening or closing the inspector moves nothing.
import { useEffect, useMemo, useRef, useState } from "react";
import { Image as KonvaImage, Layer, Rect, Stage } from "react-konva";
import type { Recipe } from "@/bindings/Recipe";
import { renderRecipe } from "./pixels";
import { useEditor } from "./store";

export const INSPECTOR_WIDTH = 320;

/** Only these Recipe fields change pixels; moving the content or resizing the Canvas never needs Rust. */
function pixelKey(r: Recipe): string {
  const { canvas: _canvas, placement, ...rest } = r;
  return JSON.stringify({ ...rest, scalePercent: placement.scalePercent });
}

function useBoxSize(ref: React.RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width: Math.floor(width), height: Math.floor(height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

function checkerboard(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 16;
  const g = c.getContext("2d")!;
  g.fillStyle = "#2a3542";
  g.fillRect(0, 0, 16, 16);
  g.fillStyle = "#222c37";
  g.fillRect(0, 0, 8, 8);
  g.fillRect(8, 8, 8, 8);
  return c;
}

export function CanvasView() {
  const boxRef = useRef<HTMLDivElement>(null);
  const { width, height } = useBoxSize(boxRef);
  const recipe = useEditor((s) => s.recipe);
  const setNotice = useEditor((s) => s.setNotice);
  const [bitmap, setBitmap] = useState<HTMLCanvasElement | null>(null);
  const checker = useMemo(checkerboard, []);

  const key = recipe ? pixelKey(recipe) : null;
  useEffect(() => {
    if (!recipe) return;
    let live = true;
    renderRecipe(recipe)
      .then((b) => live && b && setBitmap(b)) // keep the old bitmap until the new one is ready: no flicker
      .catch((e) => setNotice({ kind: "error", text: String(e) }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-render only when pixels change
  }, [key]);

  // Whole device-independent pixels for the Canvas origin, so every Canvas pixel lands on a screen pixel.
  const cw = recipe?.canvas.width ?? 0;
  const ch = recipe?.canvas.height ?? 0;
  const ox = Math.round((width - INSPECTOR_WIDTH - cw) / 2);
  const oy = Math.round((height - ch) / 2);

  return (
    <div ref={boxRef} className="absolute inset-0 overflow-hidden">
      {width > 0 && recipe && (
        <Stage width={width} height={height}>
          <Layer imageSmoothingEnabled={false} listening={false}>
            <Rect x={ox} y={oy} width={cw} height={ch} fillPatternImage={checker as unknown as HTMLImageElement} fillPatternRepeat="repeat" />
            {bitmap && <KonvaImage image={bitmap} x={ox + recipe.placement.x} y={oy + recipe.placement.y} width={bitmap.width} height={bitmap.height} />}
            <Rect x={ox - 0.5} y={oy - 0.5} width={cw + 1} height={ch + 1} stroke="rgba(255,255,255,0.25)" strokeWidth={1} />
          </Layer>
        </Stage>
      )}
    </div>
  );
}
