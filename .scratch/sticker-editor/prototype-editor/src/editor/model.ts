// PROTOTYPE (TKT-9): throwaway editor model. Vocabulary follows GLOSSARY.md.

export type Output = 'sticker' | 'icon'
export type Phase = 'empty' | 'suggestion' | 'edit'
export type LongSide = 'w' | 'h'

export interface Rect { x: number; y: number; w: number; h: number }

export interface Source {
  name: string
  img: HTMLImageElement
  w: number
  h: number
  trim: Rect // bounding box of non-transparent pixels
}

export interface EditorState {
  phase: Phase
  output: Output
  source: Source | null
  trimmed: boolean // whether the content is the Trim rect or the full Source Image
  crop: Rect | null // applied Crop, in Source Image pixels; overrides Trim
  cropDraft: Rect | null // while the Crop tool is open: the crop box, in Canvas pixels
  canvas: { w: number; h: number }
  lock: LongSide // the Canvas side held at exactly 512 (Sticker only)
  scale: number // percent of the content's own pixel size; stored exactly
  x: number // content top-left on the Canvas, whole pixels
  y: number
  notice: Notice | null
}

export type Notice =
  | { kind: 'too-big'; name: string; w: number; h: number }
  | { kind: 'too-small'; name: string; img: HTMLImageElement; w: number; h: number }

export const MIN_SCALE = 10
export const MAX_SCALE = 1000
export const STICKER_SIDE = 512
export const ICON_SIDE = 100
export const MAGNET = 8
export const STICKER_CAP = 512_000
export const ICON_CAP = 128 * 1024

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function content(s: EditorState): Rect {
  const src = s.source!
  if (s.crop) return s.crop
  return s.trimmed ? src.trim : { x: 0, y: 0, w: src.w, h: src.h }
}

export function drawnSize(s: EditorState) {
  const c = content(s)
  return { w: Math.max(1, Math.round((c.w * s.scale) / 100)), h: Math.max(1, Math.round((c.h * s.scale) / 100)) }
}


export function centred(s: EditorState): EditorState {
  const d = drawnSize(s)
  return { ...s, x: Math.round((s.canvas.w - d.w) / 2), y: Math.round((s.canvas.h - d.h) / 2) }
}

/** Change Scale while keeping the content's centre where it is. */
export function withScale(s: EditorState, scale: number): EditorState {
  const before = drawnSize(s)
  const cx = s.x + before.w / 2
  const cy = s.y + before.h / 2
  const next = { ...s, scale: clamp(scale, MIN_SCALE, MAX_SCALE) }
  const after = drawnSize(next)
  return { ...next, x: Math.round(cx - after.w / 2), y: Math.round(cy - after.h / 2) }
}

export function fit(s: EditorState): EditorState {
  const c = content(s)
  return centred({ ...s, scale: clamp(Math.min(s.canvas.w / c.w, s.canvas.h / c.h) * 100, MIN_SCALE, MAX_SCALE) })
}

export function fill(s: EditorState): EditorState {
  const c = content(s)
  return centred({ ...s, scale: clamp(Math.max(s.canvas.w / c.w, s.canvas.h / c.h) * 100, MIN_SCALE, MAX_SCALE) })
}

/** Sticker: Trim, longest side 512, other side follows content, centred. Pack Icon: Trim, fit in 100×100. */
export function suggestion(source: Source, output: Output): EditorState {
  const base: EditorState = {
    phase: 'suggestion', output, source, trimmed: true, canvas: { w: 1, h: 1 }, lock: 'w', crop: null, cropDraft: null, scale: 100, x: 0, y: 0, notice: null,
  }
  const t = source.trim
  if (output === 'icon') return fit({ ...base, canvas: { w: ICON_SIDE, h: ICON_SIDE } })
  const k = STICKER_SIDE / Math.max(t.w, t.h)
  const canvas = t.w >= t.h
    ? { w: STICKER_SIDE, h: clamp(Math.round(t.h * k), 1, STICKER_SIDE) }
    : { w: clamp(Math.round(t.w * k), 1, STICKER_SIDE), h: STICKER_SIDE }
  return fit({ ...base, canvas, lock: t.w >= t.h ? 'w' : 'h' })
}

/** Manual: untouched Source Image at 100%, on a 512×512 (or 100×100) Canvas, centred. */
export function manual(source: Source, output: Output): EditorState {
  const side = output === 'icon' ? ICON_SIDE : STICKER_SIDE
  return centred({
    phase: 'edit', output, source, trimmed: false, canvas: { w: side, h: side }, lock: 'w', crop: null, cropDraft: null, scale: 100, x: 0, y: 0, notice: null,
  })
}

/** Scan alpha for the Trim rect. Opaque images return the full rect. */
export function computeTrim(img: HTMLImageElement): Rect {
  const w = img.naturalWidth
  const h = img.naturalHeight
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0)
  const data = ctx.getImageData(0, 0, w, h).data
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] !== 0) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  if (x1 < 0) return { x: 0, y: 0, w, h }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

export interface SnapResult { x: number; y: number; guides: { v: number[]; h: number[] } }

/**
 * Shift: content edges to Canvas edges. Alt: content centrelines to Canvas centrelines.
 * Shift+Alt: both at once on one edge: the midpoint of a content edge lands on the midpoint
 * of the matching Canvas edge (e.g. top edge to top edge AND centred left-right).
 */
export function snap(x: number, y: number, w: number, h: number, cw: number, ch: number, shift: boolean, alt: boolean): SnapResult {
  const guides = { v: [] as number[], h: [] as number[] }
  if (!shift && !alt) return { x: Math.round(x), y: Math.round(y), guides }

  if (shift && alt) {
    const mx = (cw - w) / 2, my = (ch - h) / 2
    const spots: { x: number; y: number; v: number; h: number }[] = [
      { x: mx, y: 0, v: cw / 2, h: 0 }, // top
      { x: mx, y: ch - h, v: cw / 2, h: ch }, // bottom
      { x: 0, y: my, v: 0, h: ch / 2 }, // left
      { x: cw - w, y: my, v: cw, h: ch / 2 }, // right
    ]
    // An edge within the magnet distance catches; the other axis then centres outright,
    // so the user only has to aim at the edge, not at the exact midpoint.
    let best: (typeof spots)[number] | null = null
    let bestD = Infinity
    for (const p of spots) {
      const edgeD = p.h === ch / 2 ? Math.abs(x - p.x) : Math.abs(y - p.y)
      if (edgeD <= MAGNET && edgeD < bestD) { best = p; bestD = edgeD }
    }
    if (!best) return { x: Math.round(x), y: Math.round(y), guides }
    return { x: Math.round(best.x), y: Math.round(best.y), guides: { v: [best.v], h: [best.h] } }
  }

  // candidates: [content-position, guide-line]
  const xc: [number, number][] = shift ? [[0, 0], [cw - w, cw]] : [[(cw - w) / 2, cw / 2]]
  const yc: [number, number][] = shift ? [[0, 0], [ch - h, ch]] : [[(ch - h) / 2, ch / 2]]
  let nx = x, ny = y
  let best = MAGNET + 1
  for (const [p, g] of xc) if (Math.abs(x - p) <= MAGNET && Math.abs(x - p) < best) { best = Math.abs(x - p); nx = p; guides.v = [g] }
  best = MAGNET + 1
  for (const [p, g] of yc) if (Math.abs(y - p) <= MAGNET && Math.abs(y - p) < best) { best = Math.abs(y - p); ny = p; guides.h = [g] }
  return { x: Math.round(nx), y: Math.round(ny), guides }
}

/** Slider position (0–1000) ↔ Scale (10–1000%), logarithmic so 100% sits in the middle. */
export const sliderToScale = (v: number) => MIN_SCALE * Math.pow(MAX_SCALE / MIN_SCALE, v / 1000)
export const scaleToSlider = (s: number) => (1000 * Math.log(s / MIN_SCALE)) / Math.log(MAX_SCALE / MIN_SCALE)

/** Render the Canvas to pixels, the way the export would. */
export function renderOutput(s: EditorState): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = s.canvas.w
  c.height = s.canvas.h
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  const r = content(s)
  const d = drawnSize(s)
  ctx.drawImage(s.source!.img, r.x, r.y, r.w, r.h, s.x, s.y, d.w, d.h)
  return c
}

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((res) => c.toBlob((b) => res(b!), type, q))

/** Browser stand-in for the Rust encoder: WebP steps quality down until under the cap. */
export async function encode(s: EditorState, format: 'webp' | 'png') {
  const c = renderOutput(s)
  const cap = s.output === 'icon' ? ICON_CAP : STICKER_CAP
  if (format === 'png') {
    const b = await toBlob(c, 'image/png')
    return { blob: b, note: b.size > cap ? 'over the cap: the real app would reduce colours' : 'lossless', cap }
  }
  for (const q of [1, 0.95, 0.9, 0.85, 0.8, 0.7, 0.6, 0.5]) {
    const b = await toBlob(c, 'image/webp', q)
    if (b.type !== 'image/webp') return { blob: b, note: 'this browser cannot encode WebP; PNG shown', cap }
    if (b.size <= cap) return { blob: b, note: q === 1 ? 'top quality' : `quality ${Math.round(q * 100)}`, cap }
  }
  const b = await toBlob(c, 'image/webp', 0.4)
  return { blob: b, note: 'still over the cap', cap }
}

/** Whether Trim would remove anything: only true when the Source Image has transparent edges. */
export function hasTrim(src: Source) {
  return src.trim.w !== src.w || src.trim.h !== src.h
}

/**
 * Shrink the Canvas to the visible image. Only the non-512 side can shrink: a Sticker
 * always keeps one side at exactly 512. Returns null when nothing would change.
 */
export function shrunkToImage(s: EditorState): EditorState | null {
  if (s.output === 'icon') return null
  const d = drawnSize(s)
  const x0 = Math.max(0, s.x), x1 = Math.min(s.canvas.w, s.x + d.w)
  const y0 = Math.max(0, s.y), y1 = Math.min(s.canvas.h, s.y + d.h)
  if (x1 <= x0 || y1 <= y0) return null
  const ex = x1 - x0, ey = y1 - y0
  const next = s.lock === 'w'
    ? { ...s, canvas: { w: s.canvas.w, h: ey }, y: s.y - y0 }
    : { ...s, canvas: { w: ex, h: s.canvas.h }, x: s.x - x0 }
  if (next.canvas.w === s.canvas.w && next.canvas.h === s.canvas.h) return null
  return next
}

/** Crop tool: the drawn image's rect on the Canvas, which bounds the crop box. */
export function imageRect(s: EditorState): Rect {
  // whole Canvas pixels: the crop box lives on the Canvas pixel grid
  const d = drawnSize(s)
  return { x: s.x, y: s.y, w: d.w, h: d.h }
}

/** Apply the crop box: the content becomes that region; Scale stays, visible pixels don't move. */
export function applyCrop(s: EditorState): EditorState {
  const r = s.cropDraft
  if (!r) return s
  const c = content(s)
  const k = s.scale / 100
  const x0 = Math.round(c.x + (r.x - s.x) / k), y0 = Math.round(c.y + (r.y - s.y) / k)
  const x1 = Math.round(c.x + (r.x + r.w - s.x) / k), y1 = Math.round(c.y + (r.y + r.h - s.y) / k)
  // the drawn size is rounded, so keep the mapped region inside the content
  const cx0 = clamp(x0, c.x, c.x + c.w - 1), cy0 = clamp(y0, c.y, c.y + c.h - 1)
  const cx1 = clamp(x1, cx0 + 1, c.x + c.w), cy1 = clamp(y1, cy0 + 1, c.y + c.h)
  const crop = { x: cx0, y: cy0, w: cx1 - cx0, h: cy1 - cy0 }
  return { ...s, crop, cropDraft: null, x: Math.round(r.x), y: Math.round(r.y) }
}

/** Remove the crop; the uncropped content reappears around it without moving the visible pixels. */
export function resetCrop(s: EditorState): EditorState {
  if (!s.crop) return s
  const k = s.scale / 100
  const next = { ...s, crop: null }
  const c = content(next)
  return { ...next, x: Math.round(s.x - (s.crop.x - c.x) * k), y: Math.round(s.y - (s.crop.y - c.y) * k) }
}

/** How far the drawn image hangs past each Canvas edge, clockwise from the top. 0 = inside. */
export function overhang(s: EditorState) {
  const d = drawnSize(s)
  return {
    top: Math.max(0, -s.y),
    right: Math.max(0, s.x + d.w - s.canvas.w),
    bottom: Math.max(0, s.y + d.h - s.canvas.h),
    left: Math.max(0, -s.x),
  }
}
