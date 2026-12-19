// PROTOTYPE (TKT-9): the Konva Canvas, shared by every variant. Variants differ in everything around it.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Group, Image as KImage, Layer, Line, Rect, Stage } from 'react-konva'
import type Konva from 'konva'
import { ICON_SIDE, MAGNET, STICKER_SIDE, type Rect as R, content, drawnSize, imageRect, snap } from './model'
import type { Editor } from './useEditor'

type Edge = 'top' | 'bottom' | 'left' | 'right'

function checker(light: string, dark: string) {
  const c = document.createElement('canvas')
  c.width = c.height = 16
  const g = c.getContext('2d')!
  g.fillStyle = light
  g.fillRect(0, 0, 16, 16)
  g.fillStyle = dark
  g.fillRect(0, 0, 8, 8)
  g.fillRect(8, 8, 8, 8)
  return c
}

export function StickerStage({ ed, theme, accent = '#0a84ff', showOverflow = true }: {
  ed: Editor
  theme: 'light' | 'dark'
  accent?: string
  showOverflow?: boolean
}) {
  const { s } = ed
  const wrap = useRef<HTMLDivElement>(null)
  const [vp, setVp] = useState({ w: 600, h: 600 })
  const [guides, setGuides] = useState<{ v: number[]; h: number[] }>({ v: [], h: [] })
  const drag = useRef<{ edge: Edge; ox: number; oy: number; w: number; h: number; img: { x0: number; x1: number; y0: number; y1: number } } | null>(null)
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const el = wrap.current!
    const ro = new ResizeObserver(() => setVp({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const editable = s.phase === 'edit'
  const cropping = !!s.cropDraft

  // Arrow keys move 1px (Shift: 10px). Ignored while typing.
  useEffect(() => {
    if (!editable) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [contenteditable]')) return
      if (ed.s.cropDraft) {
        if (e.key === 'Enter') { e.preventDefault(); ed.applyCrop() }
        if (e.key === 'Escape') { e.preventDefault(); ed.cancelCrop() }
        return
      }
      const step = e.shiftKey ? 10 : 1
      const map: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
      }
      const d = map[e.key]
      if (!d) return
      e.preventDefault()
      ed.nudge(d[0], d[1])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editable, ed])

  const box = s.output === 'icon' ? ICON_SIDE : STICKER_SIDE
  const pad = 56
  const zoom = Math.max(0.1, Math.min((vp.w - pad * 2) / box, (vp.h - pad * 2) / box, s.output === 'icon' ? 4 : 1.5))
  const stageX = (vp.w - box * zoom) / 2
  const stageY = (vp.h - box * zoom) / 2
  const origin = dragOrigin ?? { x: (box - s.canvas.w) / 2, y: (box - s.canvas.h) / 2 }

  const pattern = useMemo(
    () => (theme === 'dark' ? checker('#2a2a2e', '#1f1f22') : checker('#ffffff', '#e6e6e6')),
    [theme],
  )

  if (!s.source) return <div ref={wrap} className="h-full w-full" />

  const c = content(s)
  const d = drawnSize(s)
  const crop = { x: c.x, y: c.y, width: c.w, height: c.h }
  const resizable: Edge[] = s.output === 'icon' ? [] : s.lock === 'w' ? ['top', 'bottom'] : ['left', 'right']

  const pointerInCanvas = (stage: Konva.Stage, o: { x: number; y: number }) => {
    const p = stage.getRelativePointerPosition()!
    return { x: p.x - o.x, y: p.y - o.y }
  }

  const onEdgeStart = (edge: Edge) => {
    const dd = drawnSize(s)
    drag.current = { edge, ox: origin.x, oy: origin.y, w: s.canvas.w, h: s.canvas.h, img: { x0: s.x, x1: s.x + dd.w, y0: s.y, y1: s.y + dd.h } }
    setDragOrigin({ ...origin })
  }
  const onEdgeMove = (e: Konva.KonvaEventObject<DragEvent>) => {
    const st = drag.current!
    const p = pointerInCanvas(e.target.getStage()!, { x: st.ox, y: st.oy })
    // Shift: the dragged edge snaps to the image's edges (whole pixels either way)
    let snapped = false
    if ((e.evt as MouseEvent).shiftKey) {
      const horiz = st.edge === 'top' || st.edge === 'bottom'
      const v = horiz ? p.y : p.x
      const cands = horiz ? [st.img.y0, st.img.y1] : [st.img.x0, st.img.x1]
      const hit = cands.filter((c) => Math.abs(c - v) <= MAGNET).sort((a, b) => Math.abs(a - v) - Math.abs(b - v))[0]
      if (hit !== undefined) {
        if (horiz) p.y = hit
        else p.x = hit
        snapped = true
      }
    }
    let size: number
    if (st.edge === 'bottom') size = p.y
    else if (st.edge === 'right') size = p.x
    else if (st.edge === 'top') size = st.h - p.y
    else size = st.w - p.x
    size = Math.max(1, Math.min(STICKER_SIDE, Math.round(size)))
    ed.resizeEdge(st.edge, size)
    // pin the handle to the edge it controls (Konva would otherwise let it float with the pointer)
    const n = e.target
    if (st.edge === 'bottom') n.position({ x: st.w / 2 - n.width() / 2, y: size - n.height() / 2 })
    if (st.edge === 'top') n.position({ x: st.w / 2 - n.width() / 2, y: -n.height() / 2 })
    if (st.edge === 'right') n.position({ x: size - n.width() / 2, y: st.h / 2 - n.height() / 2 })
    if (st.edge === 'left') n.position({ x: -n.width() / 2, y: st.h / 2 - n.height() / 2 })
    if (st.edge === 'top') setDragOrigin({ x: st.ox, y: st.oy + st.h - size })
    if (st.edge === 'left') setDragOrigin({ x: st.ox + st.w - size, y: st.oy })
    const g = { v: [] as number[], h: [] as number[] }
    if (snapped) {
      if (st.edge === 'bottom') g.h = [size]
      if (st.edge === 'top') g.h = [0]
      if (st.edge === 'right') g.v = [size]
      if (st.edge === 'left') g.v = [0]
    }
    setGuides(g)
  }
  const onEdgeEnd = () => {
    drag.current = null
    setGuides({ v: [], h: [] })
    setDragOrigin(null)
  }

  const handle = (edge: Edge) => {
    const horiz = edge === 'top' || edge === 'bottom'
    const len = 44 / zoom
    const thick = 8 / zoom
    const cx = edge === 'left' ? 0 : edge === 'right' ? s.canvas.w : s.canvas.w / 2
    const cy = edge === 'top' ? 0 : edge === 'bottom' ? s.canvas.h : s.canvas.h / 2
    const w = horiz ? len : thick
    const h = horiz ? thick : len
    return (
      <Rect
        key={edge}
        x={cx - w / 2}
        y={cy - h / 2}
        width={w}
        height={h}
        cornerRadius={thick / 2}
        fill="#fff"
        stroke={accent}
        strokeWidth={1.5}
        strokeScaleEnabled={false}
        shadowColor="black"
        shadowOpacity={0.25}
        shadowBlur={4}
        draggable
        onDragStart={() => onEdgeStart(edge)}
        onDragMove={onEdgeMove}
        onDragEnd={onEdgeEnd}
        onMouseEnter={(e) => (e.target.getStage()!.container().style.cursor = horiz ? 'ns-resize' : 'ew-resize')}
        onMouseLeave={(e) => (e.target.getStage()!.container().style.cursor = '')}
      />
    )
  }

  return (
    <div ref={wrap} className="h-full w-full">
      <Stage width={vp.w} height={vp.h} x={stageX} y={stageY} scaleX={zoom} scaleY={zoom}>
        <Layer>
          <Group x={origin.x} y={origin.y}>
            {editable && showOverflow && !cropping && (
              <KImage image={s.source.img} crop={crop} x={s.x} y={s.y} width={d.w} height={d.h} opacity={0.28} listening={false} />
            )}
            <Group clipX={0} clipY={0} clipWidth={s.canvas.w} clipHeight={s.canvas.h}>
              <Rect
                width={s.canvas.w}
                height={s.canvas.h}
                fillPatternImage={pattern as unknown as HTMLImageElement}
                fillPatternScale={{ x: 1 / zoom, y: 1 / zoom }}
                listening={false}
              />
              {!cropping && <KImage image={s.source.img} crop={crop} x={s.x} y={s.y} width={d.w} height={d.h} listening={false} />}
            </Group>
            <Rect
              width={s.canvas.w}
              height={s.canvas.h}
              stroke={editable ? accent : theme === 'dark' ? '#555' : '#c8c8c8'}
              strokeWidth={1}
              strokeScaleEnabled={false}
              listening={false}
            />
            {cropping && <CropBox ed={ed} zoom={zoom} origin={origin} accent={accent} />}
            {editable && !cropping && (
              <Rect
                x={s.x}
                y={s.y}
                width={d.w}
                height={d.h}
                fill="transparent"
                draggable
                onMouseEnter={(e) => (e.target.getStage()!.container().style.cursor = 'move')}
                onMouseLeave={(e) => (e.target.getStage()!.container().style.cursor = '')}
                onDragMove={(e) => {
                  const ev = e.evt as MouseEvent
                  const r = snap(e.target.x(), e.target.y(), d.w, d.h, s.canvas.w, s.canvas.h, ev.shiftKey, ev.altKey)
                  e.target.position({ x: r.x, y: r.y })
                  setGuides(r.guides)
                  ed.move(r.x, r.y)
                }}
                onDragEnd={() => setGuides({ v: [], h: [] })}
              />
            )}
            {guides.v.map((gx) => (
              <Line key={`v${gx}`} points={[gx, -20 / zoom, gx, s.canvas.h + 20 / zoom]} stroke="#ff2d95" strokeWidth={1} strokeScaleEnabled={false} dash={[4, 3]} listening={false} />
            ))}
            {guides.h.map((gy) => (
              <Line key={`h${gy}`} points={[-20 / zoom, gy, s.canvas.w + 20 / zoom, gy]} stroke="#ff2d95" strokeWidth={1} strokeScaleEnabled={false} dash={[4, 3]} listening={false} />
            ))}
            {editable && !cropping && resizable.map(handle)}
          </Group>
        </Layer>
      </Stage>
    </div>
  )
}

const HANDLES: [number, number][] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]

/** Crop tool: a box over the image. Outside is dimmed; eight handles resize it; drag inside to move it. */
function CropBox({ ed, zoom, origin, accent }: { ed: Editor; zoom: number; origin: { x: number; y: number }; accent: string }) {
  const { s } = ed
  const r = s.cropDraft!
  const I = imageRect(s)
  const c = content(s)
  const crop = { x: c.x, y: c.y, width: c.w, height: c.h }
  const hs = 10 / zoom
  const at = (fx: number, fy: number, b: R) => ({ x: b.x + ((fx + 1) / 2) * b.w - hs / 2, y: b.y + ((fy + 1) / 2) * b.h - hs / 2 })
  const cursor = (fx: number, fy: number) => (fx === 0 ? 'ns-resize' : fy === 0 ? 'ew-resize' : fx === fy ? 'nwse-resize' : 'nesw-resize')
  return (
    <>
      <KImage image={s.source!.img} crop={crop} x={I.x} y={I.y} width={I.w} height={I.h} opacity={0.3} listening={false} />
      <Group clipX={r.x} clipY={r.y} clipWidth={r.w} clipHeight={r.h} listening={false}>
        <KImage image={s.source!.img} crop={crop} x={I.x} y={I.y} width={I.w} height={I.h} />
      </Group>
      {[1, 2].map((i) => (
        <Line key={`gv${i}`} points={[r.x + (r.w * i) / 3, r.y, r.x + (r.w * i) / 3, r.y + r.h]} stroke="white" opacity={0.35} strokeWidth={1} strokeScaleEnabled={false} listening={false} />
      ))}
      {[1, 2].map((i) => (
        <Line key={`gh${i}`} points={[r.x, r.y + (r.h * i) / 3, r.x + r.w, r.y + (r.h * i) / 3]} stroke="white" opacity={0.35} strokeWidth={1} strokeScaleEnabled={false} listening={false} />
      ))}
      <Rect
        x={r.x} y={r.y} width={r.w} height={r.h}
        stroke="white" strokeWidth={1.5} strokeScaleEnabled={false} fill="transparent"
        draggable
        onMouseEnter={(e) => (e.target.getStage()!.container().style.cursor = 'move')}
        onMouseLeave={(e) => (e.target.getStage()!.container().style.cursor = '')}
        onDragMove={(e) => {
          const x = Math.round(Math.min(Math.max(e.target.x(), I.x), I.x + I.w - r.w))
          const y = Math.round(Math.min(Math.max(e.target.y(), I.y), I.y + I.h - r.h))
          e.target.position({ x, y })
          ed.setCropDraft({ ...r, x, y })
        }}
      />
      {HANDLES.map(([fx, fy]) => (
        <Rect
          key={`${fx}${fy}`}
          {...at(fx, fy, r)}
          width={hs} height={hs}
          fill="white" stroke={accent} strokeWidth={1.5} strokeScaleEnabled={false}
          draggable
          onMouseEnter={(e) => (e.target.getStage()!.container().style.cursor = cursor(fx, fy))}
          onMouseLeave={(e) => (e.target.getStage()!.container().style.cursor = '')}
          onDragMove={(e) => {
            const p = e.target.getStage()!.getRelativePointerPosition()!
            // snap to whole Canvas pixels
            const k = 1
            const px = Math.round(p.x - origin.x), py = Math.round(p.y - origin.y)
            let L = r.x, T = r.y, Rr = r.x + r.w, B = r.y + r.h
            if (fx === -1) L = Math.min(Math.max(px, I.x), Rr - k)
            if (fx === 1) Rr = Math.max(Math.min(px, I.x + I.w), L + k)
            if (fy === -1) T = Math.min(Math.max(py, I.y), B - k)
            if (fy === 1) B = Math.max(Math.min(py, I.y + I.h), T + k)
            const next = { x: L, y: T, w: Rr - L, h: B - T }
            e.target.position(at(fx, fy, next))
            ed.setCropDraft(next)
          }}
        />
      ))}
    </>
  )
}
