// PROTOTYPE (TKT-9): building blocks the variants arrange differently. Not a layout.
import { useEffect, useState } from 'react'
import { Check, Crop, Crosshair, Folder, TriangleAlert, Lock, RotateCcw, Scissors, Shrink, Sparkles, Square, Wand2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Label } from '@/components/ui/label'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { drawnSize, encode, hasTrim, overhang, scaleToSlider, shrunkToImage, sliderToScale } from './model'
import type { Editor } from './useEditor'

// Local test set (gitignored). Empty if you cloned without it: use "Open file…".
const TEST_SET = import.meta.glob('../../../test-set/**/*.{jpg,jpeg,png,webp,gif,jfif}', {
  query: '?url', import: 'default', eager: true,
}) as Record<string, string>
export const testImages = Object.entries(TEST_SET)
  .map(([path, url]) => ({ name: path.split('/test-set/')[1], url }))
  .sort((a, b) => a.name.localeCompare(b.name))

export function ImagePicker({ ed, className }: { ed: Editor; className?: string }) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <select
        className="h-8 max-w-56 rounded-md border bg-transparent px-2 text-sm"
        value=""
        onChange={(e) => {
          const t = testImages.find((i) => i.url === e.target.value)
          if (t) ed.open(t.url, t.name.split('/').pop()!)
        }}
      >
        <option value="">{ed.s.source?.name ?? 'Pick a test meme…'}</option>
        {testImages.map((i) => <option key={i.url} value={i.url}>{i.name}</option>)}
      </select>
      <label className="cursor-pointer text-sm underline-offset-2 hover:underline">
        Open file…
        <input
          type="file"
          accept="image/*,.jfif"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) ed.open(URL.createObjectURL(f), f.name)
            e.target.value = ''
          }}
        />
      </label>
    </div>
  )
}

export function OutputSwitch({ ed, className }: { ed: Editor; className?: string }) {
  return (
    <ToggleGroup
      className={className}
      variant="outline"
      size="sm"
      value={[ed.s.output]}
      onValueChange={(v) => v[0] && ed.setOutput(v[0] as 'sticker' | 'icon')}
    >
      <ToggleGroupItem value="sticker">Sticker</ToggleGroupItem>
      <ToggleGroupItem value="icon">Pack Icon</ToggleGroupItem>
    </ToggleGroup>
  )
}

/** Number box that commits on Enter or blur, so typing "3" on the way to "300" doesn't jump. */
export function NumField({ value, onCommit, suffix, className, decimals = 0 }: {
  value: number; onCommit: (n: number) => void; suffix?: string; className?: string; decimals?: number
}) {
  const shown = value.toFixed(decimals)
  const [text, setText] = useState(shown)
  // Re-sync after every commit, not only when the value changes: typing 600 into a box that
  // is already clamped at 512 leaves the value at 512, and the box must still snap back to it.
  const [commits, setCommits] = useState(0)
  useEffect(() => setText(shown), [shown, commits])
  const commit = () => {
    const n = parseFloat(text)
    if (Number.isFinite(n)) onCommit(n)
    setCommits((c) => c + 1)
  }
  return (
    <div className={cn('relative', className)}>
      <Input
        className="h-8 pr-7 text-right tabular-nums"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
      />
      {suffix && <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs opacity-60">{suffix}</span>}
    </div>
  )
}

export function CanvasControls({ ed, compact }: { ed: Editor; compact?: boolean }) {
  const { s } = ed
  if (s.output === 'icon') return <p className="text-sm opacity-70">Pack Icon Canvas is always 100 × 100.</p>
  const row = (side: 'h' | 'w', label: string) => {
    const locked = s.lock === side
    return (
      <div className="flex items-center gap-2">
        <span className="w-12 text-xs opacity-70">{label}</span>
        {locked
          ? <div className="flex h-8 w-24 items-center justify-end rounded-lg border border-transparent bg-white/5 pr-2 text-sm tabular-nums opacity-60">512 <span className="ml-1 text-xs">px</span></div>
          : <NumField className="w-24" value={side === 'h' ? s.canvas.h : s.canvas.w} suffix="px" onCommit={(n) => ed.setSide(side, n)} />}
        <Button
          variant={locked ? 'secondary' : 'outline'}
          size="sm"
          aria-pressed={locked}
          title={locked ? `${label} is locked to 512px` : `Lock ${label.toLowerCase()} to 512px`}
          onClick={() => ed.lockSide(side)}
          className={cn(locked && 'ring-1 ring-[#3390ec]')}
        >
          {locked ? <Lock className="size-3" /> : null} 512
        </Button>
      </div>
    )
  }
  return (
    <div className={cn('flex gap-2', compact ? 'flex-row flex-wrap items-center gap-4' : 'flex-col')}>
      {row('h', 'Height')}
      {row('w', 'Width')}
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={ed.square}><Square className="size-3.5" /> 512 × 512</Button>
        <Button variant="outline" size="sm" disabled={!shrunkToImage(s)} onClick={ed.shrinkToImage}>
          <Shrink className="size-3.5" /> Shrink canvas to image
        </Button>
      </div>
    </div>
  )
}

export function ScaleControls({ ed, compact }: { ed: Editor; compact?: boolean }) {
  const { s } = ed
  const d = drawnSize(s)
  return (
    <div className={cn('flex gap-3', compact ? 'flex-row flex-wrap items-center' : 'flex-col')}>
      <div className={cn('flex items-center gap-3', compact ? 'w-72' : '')}>
        <Slider
          min={0}
          max={1000}
          value={scaleToSlider(s.scale)}
          onValueChange={(v) => ed.setScale(sliderToScale(v as number))}
        />
        <NumField className="w-24 shrink-0" value={s.scale} decimals={2} suffix="%" onCommit={ed.setScale} />
      </div>
      <div className="flex items-center gap-2">
        <span className="w-12 text-xs opacity-70">Height</span>
        <NumField className="w-24" value={d.h} suffix="px" onCommit={(n) => ed.setPixelSize(n, 'h')} />
      </div>
      <div className="flex items-center gap-2">
        <span className="w-12 text-xs opacity-70">Width</span>
        <NumField className="w-24" value={d.w} suffix="px" onCommit={(n) => ed.setPixelSize(n, 'w')} />
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={ed.fit}>Fit</Button>
        <Button variant="outline" size="sm" onClick={ed.fill}>Fill</Button>
      </div>
    </div>
  )
}

export function PositionControls({ ed }: { ed: Editor }) {
  const o = ed.s.source ? overhang(ed.s) : { top: 0, right: 0, bottom: 0, left: 0 }
  const any = o.top + o.right + o.bottom + o.left > 0
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <span className="text-xs opacity-70">X</span>
        <NumField className="w-20" value={ed.s.x} suffix="px" onCommit={(n) => ed.move(n, ed.s.y)} />
        <span className="text-xs opacity-70">Y</span>
        <NumField className="w-20" value={ed.s.y} suffix="px" onCommit={(n) => ed.move(ed.s.x, n)} />
        <Button variant="outline" size="sm" onClick={ed.centre} title="Center image on the Canvas"><Crosshair className="size-3.5" /> Center</Button>
      </div>
      {/* overhang readout: fixed layout, only the numbers and colour change */}
      <div className="flex items-center gap-2 text-xs">
        <span className="w-16 opacity-70">Overhang</span>
        {(['top', 'right', 'bottom', 'left'] as const).map((k) => (
          <span key={k} className={cn('w-12 tabular-nums', o[k] > 0 ? 'text-amber-400' : 'opacity-40')} title={`${k}: ${o[k]}px past the Canvas edge`}>
            {k[0].toUpperCase()} {o[k]}
          </span>
        ))}
      </div>
      <p className={cn('h-4 text-[11px]', any ? 'text-amber-400/80' : 'opacity-0')}>Overhanging pixels are cut on export.</p>
    </div>
  )
}

export const CROP_HELP = 'Drag the handles to crop · drag inside to move the box · Enter applies · Esc cancels'
export const SNAP_HELP = 'Drag to move. Shift: snap edges · Alt: snap centres · Shift+Alt: edge midpoint to edge midpoint · Arrows: 1px · Shift+drag a Canvas handle: snap to image edge'

/** Tools that need the macOS helper are stubs here. */
export const tools = [
  { id: 'trim', label: 'Trim', icon: Scissors },
  { id: 'cutout', label: 'Remove background', icon: Wand2, stub: 'Apple Vision via the Swift helper (not in the prototype)' },
  { id: 'enhance', label: 'Enhance', icon: Sparkles, stub: 'Super Resolution via the Swift helper (not in the prototype)' },
] as const

type Encoded = { size: number; note: string; cap: number; blob: Blob }

// "Last-used folder" for this session. The Tauri app would remember it between launches.
let lastFolder: { name: string; handle?: FileSystemDirectoryHandle } = { name: 'Downloads' }

export function SaveDialog({ ed, open, onOpenChange }: { ed: Editor; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { s } = ed
  const [format, setFormat] = useState<'webp' | 'png'>('webp')
  const [enc, setEnc] = useState<Partial<Record<'webp' | 'png', Encoded>>>({})
  const [folder, setFolder] = useState(lastFolder)
  const [folderNote, setFolderNote] = useState<string | null>(null)
  const base = (s.source?.name ?? 'sticker').replace(/\.[^.]+$/, '') + (s.output === 'icon' ? '-icon' : '')
  const [name, setName] = useState(base)
  useEffect(() => { if (open) { setName(base); setFolder(lastFolder); setFolderNote(null) } }, [open, base])

  // Encode both formats once when the dialog opens, so switching format is instant and nothing re-lays out.
  useEffect(() => {
    if (!open || !s.source) return
    let alive = true
    setEnc({})
    for (const f of ['webp', 'png'] as const) {
      encode(s, f).then((r) => alive && setEnc((p) => ({ ...p, [f]: { size: r.blob.size, note: r.note, cap: r.cap, blob: r.blob } })))
    }
    return () => { alive = false }
  }, [open, s])

  const chooseFolder = async () => {
    const picker = (window as unknown as { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker
    if (!picker) {
      setFolderNote('This browser has no folder picker. The app opens the native macOS folder dialog here.')
      return
    }
    try {
      const handle = await picker({ mode: 'readwrite', startIn: 'downloads' })
      setFolder({ name: handle.name, handle })
    } catch { /* cancelled */ }
  }

  const cutBy = s.source ? overhang(s) : { top: 0, right: 0, bottom: 0, left: 0 }
  const cut = cutBy.top + cutBy.right + cutBy.bottom + cutBy.left > 0
  const cur = enc[format]
  const fileName = `${name}.${format}`
  const save = async () => {
    if (!cur) return
    lastFolder = folder
    if (folder.handle) {
      const fh = await folder.handle.getFileHandle(fileName, { create: true })
      const w = await fh.createWritable()
      await w.write(cur.blob)
      await w.close()
    } else {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(cur.blob)
      a.download = fileName
      a.click()
    }
    onOpenChange(false)
  }

  const card = (f: 'webp' | 'png', label: string) => {
    const e = enc[f]
    const over = e && e.size > e.cap
    return (
      <button
        type="button"
        onClick={() => setFormat(f)}
        className={cn(
          'flex flex-col items-start gap-0.5 rounded-lg border p-3 text-left transition-colors',
          format === f ? 'border-[#3390ec] bg-[#3390ec]/10' : 'border-white/10 hover:border-white/25',
        )}
      >
        <span className="text-sm font-medium">{label}</span>
        {/* fixed-size number area: the text changes, the box never does */}
        <span className={cn('h-8 text-2xl leading-8 font-semibold tabular-nums', over && 'text-red-500', !e && 'opacity-30')}>
          {e ? `${(e.size / 1000).toFixed(1)} KB` : '–––.– KB'}
        </span>
        <span className="h-4 truncate text-xs opacity-60">{e ? e.note : 'encoding…'}</span>
      </button>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Save {s.output === 'icon' ? 'Pack Icon' : 'Sticker'}</DialogTitle>
          <DialogDescription>
            {s.canvas.w} × {s.canvas.h}px · limit {((s.output === 'icon' ? 128 * 1024 : 512_000) / 1000).toFixed(0)} KB · sizes are browser estimates
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {cut && (
            <div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <span>
                Part of the image hangs past the Canvas and will be cut off:
                top {cutBy.top}, right {cutBy.right}, bottom {cutBy.bottom}, left {cutBy.left}px.
              </span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            {card('webp', 'WebP')}
            {card('png', 'PNG')}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>File name</Label>
            <div className="flex items-center gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
              <span className="w-12 shrink-0 text-sm opacity-60">.{format}</span>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Folder</Label>
            <div className="flex items-center gap-2">
              <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/10 px-2.5 text-sm">
                <Folder className="size-3.5 shrink-0 opacity-60" />
                <span className="truncate">{folder.name}</span>
              </div>
              <Button variant="outline" size="sm" onClick={chooseFolder}>Choose…</Button>
            </div>
            <p className="h-4 text-xs opacity-60">{folderNote ?? (folder.handle ? '' : 'Starts in the last-used folder.')}</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button className="text-white" style={{ background: '#3390ec' }} disabled={!cur} onClick={save}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Crop tool controls. Same footprint in both states, so the inspector doesn't jump. */
export function CropControls({ ed }: { ed: Editor }) {
  const { s } = ed
  const r = s.cropDraft
  return (
    <div className="flex h-8 items-center gap-2">
      {r ? (
        <>
          <span className="w-24 text-xs tabular-nums opacity-70" title="Crop box size in Canvas pixels">{r.w} × {r.h}px</span>
          <Button size="sm" className="text-white" style={{ background: '#3390ec' }} onClick={ed.applyCrop}><Check className="size-3.5" /> Apply</Button>
          <Button size="sm" variant="outline" onClick={ed.cancelCrop}>Cancel</Button>
        </>
      ) : (
        <>
          <Button size="sm" variant="outline" onClick={ed.startCrop}><Crop className="size-3.5" /> Crop…</Button>
          <Button size="sm" variant="ghost" disabled={!s.crop} onClick={ed.resetCrop}><RotateCcw className="size-3.5" /> Reset crop</Button>
        </>
      )}
    </div>
  )
}

export function ImportNotice({ ed, dark }: { ed: Editor; dark?: boolean }) {
  const n = ed.s.notice
  if (!n) return null
  return (
    <div className={cn('mx-auto max-w-sm rounded-xl border p-5 text-sm shadow-lg', dark ? 'border-white/10 bg-neutral-900 text-white' : 'bg-white')}>
      {n.kind === 'too-big' ? (
        <>
          <p className="font-medium">{n.name} is too big ({n.w} × {n.h}px).</p>
          <p className="mt-1 opacity-70">The limit is 5120px on each side. Shrink it in another app and try again.</p>
          <Button className="mt-4" size="sm" variant="outline" onClick={ed.dismiss}>OK</Button>
        </>
      ) : (
        <>
          <p className="font-medium">{n.name} is tiny ({n.w} × {n.h}px).</p>
          <p className="mt-1 opacity-70">Upscale it so the longest side is at least 52px? On macOS 26+ this would be Enhance.</p>
          <div className="mt-4 flex gap-2">
            <Button size="sm" onClick={ed.acceptUpscale}>Upscale</Button>
            <Button size="sm" variant="outline" onClick={ed.dismiss}>Don’t load</Button>
          </div>
        </>
      )}
    </div>
  )
}

export function stateLine(ed: Editor) {
  const { s } = ed
  if (!s.source) return s.notice ? `notice: ${s.notice.kind}` : 'no image'
  const d = drawnSize(s)
  return `${s.phase} · ${s.output} · canvas ${s.canvas.w}×${s.canvas.h} · scale ${s.scale.toFixed(2)}% · drawn ${d.w}×${d.h} · at ${s.x},${s.y} · trim ${hasTrim(s.source) ? (s.trimmed ? 'on' : 'off') : 'n/a'}`
}

/** Trim only removes fully transparent edges, so on opaque memes it has nothing to do. Say so. */
export function trimInfo(ed: Editor) {
  const src = ed.s.source
  if (!src) return { can: false, label: 'Trim', note: '' }
  if (ed.s.crop) return { can: false, label: 'Trim (cropped)', note: 'A crop is applied, so Trim has no effect. Reset the crop to use Trim again.' }
  if (!hasTrim(src)) return { can: false, label: 'Trim: nothing to trim', note: 'Trim only cuts fully transparent edges. This image has none, so Trim changes nothing.' }
  const t = src.trim
  return {
    can: true,
    label: `Trim ${ed.s.trimmed ? 'on' : 'off'}`,
    note: `Trim cuts the transparent edges: ${src.w}×${src.h} → ${t.w}×${t.h}px. With Trim off, the margin counts towards size, Fit and Fill.`,
  }
}
