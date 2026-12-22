// What the Canvas looks like: the part of the content on it is exactly the export (spec 13.3), the rest is a
// faint ghost. Drawn apart from the handles, so a test can compare it with Rust's `compose`. While the Crop
// tool is open all of the content is drawn in full, and the tool itself dims what is outside its box.
import { useMemo } from "react";
import { Group, Image as KonvaImage, Rect } from "react-konva";
import type { CanvasSize } from "@/bindings/CanvasSize";
import type { PixelRect } from "@/bindings/PixelRect";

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

type Props = {
  canvas: CanvasSize;
  content: PixelRect;
  bitmap: HTMLCanvasElement;
  /** Whether the Crop tool is open. */
  cropping: boolean;
  /** Whether content past the Canvas edge shows. */
  showOverhang: boolean;
  zoom: number;
};

export function Artwork({ canvas, content, bitmap, cropping, showOverhang, zoom }: Props) {
  const checker = useMemo(checkerboard, []);
  const clear = cropping ? content : { x: 0, y: 0, ...canvas };
  // Undoing the zoom keeps the squares the same size on screen.
  const background = <Rect {...canvas} fillPatternImage={checker as unknown as HTMLImageElement} fillPatternScale={{ x: 1 / zoom, y: 1 / zoom }} />;
  return (
    <>
      {background}
      {showOverhang && !cropping && <KonvaImage image={bitmap} {...content} opacity={0.28} />}
      <Group clipX={clear.x} clipY={clear.y} clipWidth={clear.width} clipHeight={clear.height}>
        {/* The ghost is under here too; the checkerboard hides it, so see-through pixels look right. */}
        {background}
        <KonvaImage image={bitmap} {...content} />
      </Group>
      {/* Half a screen pixel out, so the line never covers a Canvas pixel. */}
      <Rect
        x={-0.5 / zoom}
        y={-0.5 / zoom}
        width={canvas.width + 1 / zoom}
        height={canvas.height + 1 / zoom}
        stroke="rgba(255,255,255,0.25)"
        strokeWidth={1}
        strokeScaleEnabled={false}
      />
    </>
  );
}
