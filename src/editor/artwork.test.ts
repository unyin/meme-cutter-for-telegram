// Preview equals export (spec 13.3): at 100% view zoom, what Konva draws on the Canvas is Rust's composed
// output. The expected pixels come from Rust (`compose_matches_the_fixture…` in src-tauri/src/pipeline.rs).
import { expect, test } from "bun:test";
import "konva/napi-backend";
import { type Canvas, createCanvas, ImageData } from "@napi-rs/canvas";
import Konva from "konva";
import { createElement } from "react";
import { KonvaRenderer } from "react-konva";
import { Artwork } from "./Artwork";

globalThis.document ??= { createElement: () => createCanvas(1, 1) } as unknown as Document;

const [WIDTH, HEIGHT] = [24, 16];
const canvas = { width: 20, height: 20 };
const placement = { x: -2, y: 8 };
/** Room around the Canvas, so a pixel drawn outside it would show. */
const ORIGIN = 30;

/** The same content as in the Rust test. */
function content(): Canvas {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const x = i % WIDTH;
    data.set([x * 10, Math.floor(i / WIDTH) * 15, (i * 7) % 256, [0, 128, 255][Math.min(2, Math.floor(x / 4))]], i * 4);
  }
  const c = createCanvas(WIDTH, HEIGHT);
  c.getContext("2d").putImageData(new ImageData(data, WIDTH, HEIGHT), 0, 0);
  return c;
}

function draw(zoom: number, showOverhang: boolean) {
  const stage = new Konva.Stage({ width: 200, height: 200, x: ORIGIN, y: ORIGIN, scaleX: zoom, scaleY: zoom } as Konva.StageConfig);
  const layer = new Konva.Layer({ imageSmoothingEnabled: false });
  stage.add(layer);
  const root = KonvaRenderer.createContainer(layer as never, 0, null, false, null, "", console.error, console.error, console.error, () => {}, null);
  const bitmap = content() as unknown as HTMLCanvasElement;
  const element = createElement(Artwork, { canvas, content: { ...placement, width: WIDTH, height: HEIGHT }, bitmap, cropping: false, showOverhang, zoom });
  KonvaRenderer.updateContainerSync(element, root, null, null);
  KonvaRenderer.flushSyncWork();
  layer.draw();
  const drawn = layer.getCanvas()._canvas as unknown as Canvas;
  const { data } = drawn.getContext("2d").getImageData(0, 0, 200, 200);
  return (x: number, y: number) => [...data.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 4)];
}

for (const [zoom, showOverhang] of [[1, false], [1, true], [3, true]] as const) {
  test(`the Canvas shows Rust's composed pixels at ${zoom * 100}%${showOverhang ? ", with the overhang ghost" : ""}`, async () => {
    const composed = new Uint8Array(await Bun.file(`${import.meta.dir}/composed.fixture.rgba`).arrayBuffer());
    const pixel = draw(zoom, showOverhang);
    let worst = 0;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const [r, g, b, a] = composed.slice((y * canvas.width + x) * 4);
        // Every screen pixel of this Canvas pixel, over its own square of the checkerboard.
        for (let sy = 0; sy < zoom; sy++) {
          for (let sx = 0; sx < zoom; sx++) {
            const [px, py] = [x * zoom + sx, y * zoom + sy];
            const dark = Math.floor(px / 8) % 2 === Math.floor(py / 8) % 2;
            const under = dark ? [0x22, 0x2c, 0x37] : [0x2a, 0x35, 0x42];
            const want = [r, g, b].map((v, i) => (v * a + under[i] * (255 - a)) / 255);
            const got = pixel(ORIGIN + px, ORIGIN + py);
            worst = Math.max(worst, ...want.map((v, i) => Math.abs(v - got[i])));
          }
        }
      }
    }
    // 1: a browser canvas keeps see-through pixels premultiplied, which rounds once more.
    expect(worst).toBeLessThanOrEqual(1.01);
  });
}
