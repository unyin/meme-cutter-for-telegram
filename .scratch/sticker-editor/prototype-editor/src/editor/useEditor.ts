// PROTOTYPE (TKT-9): throwaway state hook shared by every layout variant.
import { useCallback, useMemo, useState } from 'react'
import {
  type EditorState, type Output, type Source, STICKER_SIDE, centred, clamp, computeTrim, content,
  applyCrop, fill, fit, imageRect, manual, resetCrop, shrunkToImage, suggestion, withScale,
} from './model'

const EMPTY: EditorState = {
  phase: 'empty', output: 'sticker', source: null, trimmed: true, canvas: { w: STICKER_SIDE, h: STICKER_SIDE }, lock: 'w', crop: null, cropDraft: null,
  scale: 100, x: 0, y: 0, notice: null,
}

function loadImg(url: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image()
    img.onload = () => res(img)
    img.onerror = rej
    img.src = url
  })
}

function makeSource(name: string, img: HTMLImageElement): Source {
  return { name, img, w: img.naturalWidth, h: img.naturalHeight, trim: computeTrim(img) }
}

export function useEditor() {
  const [s, set] = useState<EditorState>(EMPTY)

  const open = useCallback(async (url: string, name: string) => {
    const img = await loadImg(url)
    const w = img.naturalWidth, h = img.naturalHeight
    if (w > 5120 || h > 5120) return set({ ...EMPTY, notice: { kind: 'too-big', name, w, h } })
    if (Math.max(w, h) < 52) return set({ ...EMPTY, notice: { kind: 'too-small', name, img, w, h } })
    set((p) => suggestion(makeSource(name, img), p.output))
  }, [])

  /** Plain-resize stand-in for the "upscale to 52px" offer. Enhance would be the macOS path. */
  const acceptUpscale = useCallback(async () => {
    if (s.notice?.kind !== 'too-small') return
    const { img, name, w, h } = s.notice
    const k = 52 / Math.max(w, h)
    const c = document.createElement('canvas')
    c.width = Math.round(w * k)
    c.height = Math.round(h * k)
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    const up = await loadImg(c.toDataURL('image/png'))
    set((p) => suggestion(makeSource(name, up), p.output))
  }, [s.notice])

  const dismiss = useCallback(() => set(EMPTY), [])

  const actions = useMemo(() => ({
    adjust: () => set((p) => ({ ...p, phase: 'edit' })),
    manual: () => set((p) => manual(p.source!, p.output)),
    resetToSuggestion: () => set((p) => suggestion(p.source!, p.output)),
    setOutput: (output: Output) => set((p) => {
      if (!p.source) return { ...p, output }
      const next = suggestion(p.source, output)
      return { ...next, phase: p.phase }
    }),
    setScale: (scale: number) => set((p) => withScale(p, scale)),
    /** Type the drawn width or height; Scale follows, keeping proportions. */
    setPixelSize: (px: number, side: 'w' | 'h') => set((p) => {
      const c = content(p)
      return withScale(p, (px / (side === 'w' ? c.w : c.h)) * 100)
    }),
    fit: () => set(fit),
    centre: () => set(centred),
    fill: () => set(fill),
    move: (x: number, y: number) => set((p) => ({ ...p, x: Math.round(x), y: Math.round(y) })),
    nudge: (dx: number, dy: number) => set((p) => ({ ...p, x: p.x + dx, y: p.y + dy })),
    /** Edge drag: the content stays fixed relative to the opposite edge. */
    resizeEdge: (edge: 'top' | 'bottom' | 'left' | 'right', size: number) => set((p) => {
      const n = clamp(Math.round(size), 1, STICKER_SIDE)
      if (edge === 'top') return { ...p, canvas: { ...p.canvas, h: n }, y: p.y + (n - p.canvas.h) }
      if (edge === 'bottom') return { ...p, canvas: { ...p.canvas, h: n } }
      if (edge === 'left') return { ...p, canvas: { ...p.canvas, w: n }, x: p.x + (n - p.canvas.w) }
      return { ...p, canvas: { ...p.canvas, w: n } }
    }),
    /** Number box for the unlocked side: keeps the content centred. The locked side stays 512. */
    setSide: (side: 'w' | 'h', n: number) => set((p) => {
      if (side === p.lock) return p
      const v = clamp(Math.round(n) || 1, 1, STICKER_SIDE)
      const canvas = side === 'h' ? { w: p.canvas.w, h: v } : { w: v, h: p.canvas.h }
      return { ...p, canvas, x: p.x + Math.round((canvas.w - p.canvas.w) / 2), y: p.y + Math.round((canvas.h - p.canvas.h) / 2) }
    }),
    /** "512" button: that side becomes 512 and locked; the other side keeps its value and unlocks. */
    lockSide: (side: 'w' | 'h') => set((p) => {
      if (side === p.lock) return p
      const canvas = side === 'h' ? { w: p.canvas.w, h: STICKER_SIDE } : { w: STICKER_SIDE, h: p.canvas.h }
      return { ...p, lock: side, canvas, x: p.x + Math.round((canvas.w - p.canvas.w) / 2), y: p.y + Math.round((canvas.h - p.canvas.h) / 2) }
    }),
    square: () => set((p) => centred({ ...p, canvas: { w: STICKER_SIDE, h: STICKER_SIDE } })),
    startCrop: () => set((p) => ({ ...p, cropDraft: imageRect(p) })),
    setCropDraft: (r: { x: number; y: number; w: number; h: number }) => set((p) => ({ ...p, cropDraft: r })),
    applyCrop: () => set(applyCrop),
    cancelCrop: () => set((p) => ({ ...p, cropDraft: null })),
    resetCrop: () => set(resetCrop),
    shrinkToImage: () => set((p) => shrunkToImage(p) ?? p),
    /** Toggling Trim adds or removes the transparent margin around the content; visible pixels don't move. */
    toggleTrim: () => set((p) => {
      const t = p.source!.trim
      const dx = Math.round((t.x * p.scale) / 100), dy = Math.round((t.y * p.scale) / 100)
      return p.trimmed ? { ...p, trimmed: false, x: p.x - dx, y: p.y - dy } : { ...p, trimmed: true, x: p.x + dx, y: p.y + dy }
    }),
  }), [])

  return { s, open, acceptUpscale, dismiss, ...actions }
}

export type Editor = ReturnType<typeof useEditor>
