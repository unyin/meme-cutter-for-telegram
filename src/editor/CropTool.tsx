// The Crop tool's box (spec 6.4): react-image-crop, laid over the Stage exactly on the content. It gives the
// thirds lines, the eight handles and the arrow keys; its look is in index.css.
// The store's box in whole Canvas pixels stays the only truth.
import { ReactCrop } from "react-image-crop";
import type { PixelRect } from "@/bindings/PixelRect";
import { boxFromScreen, boxToScreen } from "./geometry";
import { useEditor } from "./store";
import type { Point } from "./view";

type Props = {
  box: PixelRect;
  /** False once applied: still drawn, but it takes no pointer or keys (the store ignores a closed tool). */
  live: boolean;
  /** The drawn content, which the box can't leave. */
  content: PixelRect;
  zoom: number;
  /** The Canvas's top-left corner in the Canvas area. */
  origin: Point;
};

export function CropTool({ box, live, content, zoom, origin }: Props) {
  const setCropBox = useEditor((s) => s.setCropBox);
  const setCropDrag = useEditor((s) => s.setCropDrag);
  // The library's arrow steps are screen pixels, held on the class: one Canvas pixel, or ten with Shift, at
  // this zoom. It reads them at key press, and there is only ever one crop box.
  ReactCrop.nudgeStep = zoom;
  ReactCrop.nudgeStepMedium = 10 * zoom;
  ReactCrop.nudgeStepLarge = 100 * zoom;
  const size = { width: content.width * zoom, height: content.height * zoom };
  const screen = boxToScreen(box, content, zoom);
  return (
    // The library takes any button; only the left one may move the box. The middle one still pans (CanvasView).
    <div style={{ pointerEvents: live ? undefined : "none" }} onPointerDownCapture={(e) => e.button !== 0 && e.stopPropagation()}>
      <ReactCrop
        className="crop-tool"
        style={{ position: "absolute", left: origin.x + content.x * zoom, top: origin.y + content.y * zoom }}
        crop={{ unit: "px", ...screen }}
        onChange={(crop) => setCropBox(boxFromScreen(crop, content, zoom))}
        onDragStart={() => setCropDrag(true)}
        onDragEnd={() => setCropDrag(false)}
        minWidth={zoom}
        minHeight={zoom}
        keepSelection
        ruleOfThirds
      >
        {/* Dims outside the box; the library's child wrapper clips it to the content. Its own SVG mask is
            hidden: WebKit draws a large one at reduced resolution, which blurs the edge. */}
        <div style={{ ...size, position: "relative" }}>
          <div className="crop-dim" style={{ left: screen.x, top: screen.y, width: screen.width, height: screen.height }} />
        </div>
      </ReactCrop>
    </div>
  );
}
