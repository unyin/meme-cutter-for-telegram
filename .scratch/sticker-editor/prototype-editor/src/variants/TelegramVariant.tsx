// PROTOTYPE (TKT-9) variant B: Telegram's in-app sticker maker. Dark, full-bleed, no sidebars.
// Suggestion choices are big pills under the Canvas; Adjust shows a tool row, and each tool
// opens one small drawer of controls at a time.
import { useState } from 'react'
import { Crop, Maximize2, Move, Scaling, X } from 'lucide-react'
import { StickerStage } from '@/editor/StickerStage'
import {
  CanvasControls, CropControls, ImagePicker, ImportNotice, OutputSwitch, PositionControls, SNAP_HELP, SaveDialog, ScaleControls, tools, trimInfo,
} from '@/editor/controls'
import type { Editor } from '@/editor/useEditor'
import { cn } from '@/lib/utils'

export const name = 'Telegram sticker maker'

const BLUE = '#3390ec'

type Tool = 'canvas' | 'size' | 'position' | 'crop' | (typeof tools)[number]['id']

function Pill({ children, primary, onClick }: { children: React.ReactNode; primary?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'h-11 min-w-28 rounded-full px-6 text-[15px] font-medium transition active:scale-95',
        primary ? 'text-white' : 'bg-white/10 text-white hover:bg-white/15',
      )}
      style={primary ? { background: BLUE } : undefined}
    >
      {children}
    </button>
  )
}

export function TelegramVariant({ ed }: { ed: Editor }) {
  const { s } = ed
  const [saving, setSaving] = useState(false)
  const [tool, setTool] = useState<Tool | null>('size')
  const editing = s.phase === 'edit'

  const row: { id: Tool; label: string; icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }> }[] = [
    { id: 'canvas', label: 'Canvas', icon: Maximize2 },
    { id: 'size', label: 'Size', icon: Scaling },
    { id: 'position', label: 'Move', icon: Move },
    ...tools.map((t) => ({ id: t.id as Tool, label: t.id === 'cutout' ? 'Cut out' : t.label, icon: t.icon })),
    { id: 'crop', label: 'Crop', icon: Crop },
  ]
  const stub = tools.find((t) => t.id === tool && 'stub' in t) as { stub: string } | undefined

  return (
    <div className="dark flex h-screen flex-col bg-[#0f0f10] text-white">
      <header className="flex h-14 shrink-0 items-center gap-3 px-4">
        <button className="grid size-9 place-items-center rounded-full bg-white/10" title="Close"><X className="size-4" /></button>
        <ImagePicker ed={ed} className="text-white/80 [&_select]:border-white/15" />
        <div className="flex-1" />
        <OutputSwitch ed={ed} />
        <div className="flex-1" />
        {editing && <button className="text-sm text-white/70 hover:text-white" onClick={ed.resetToSuggestion}>Reset</button>}
        <button
          disabled={!s.source}
          onClick={() => setSaving(true)}
          className="h-9 rounded-full px-5 text-sm font-semibold text-white disabled:opacity-40"
          style={{ background: BLUE }}
        >
          Save
        </button>
      </header>

      <main className="relative min-h-0 flex-1">
        {s.source ? <StickerStage ed={ed} theme="dark" accent={BLUE} /> : (
          <div className="grid h-full place-items-center">
            {s.notice ? <ImportNotice ed={ed} dark /> : <p className="text-white/40">Pick a test meme or open a file</p>}
          </div>
        )}
        {editing && <p className="absolute bottom-2 left-1/2 -translate-x-1/2 text-xs whitespace-nowrap text-white/40">{SNAP_HELP}</p>}
      </main>

      {s.phase === 'suggestion' && (
        <footer className="flex shrink-0 flex-col items-center gap-3 pt-2 pb-8">
          <p className="text-sm text-white/50">Suggested · {s.canvas.w} × {s.canvas.h} · {s.scale.toFixed(2)}%</p>
          <div className="flex gap-3">
            <Pill onClick={ed.manual}>Manual</Pill>
            <Pill onClick={ed.adjust}>Adjust</Pill>
            <Pill primary onClick={() => setSaving(true)}>Confirm</Pill>
          </div>
        </footer>
      )}

      {editing && (
        <footer className="flex shrink-0 flex-col items-center gap-3 pb-8">
          {/* one drawer at a time */}
          {tool && (
            <div className="min-h-16 rounded-2xl bg-white/[0.06] px-5 py-4 backdrop-blur">
              {tool === 'canvas' && <CanvasControls ed={ed} compact />}
              {tool === 'size' && <ScaleControls ed={ed} compact />}
              {tool === 'position' && <PositionControls ed={ed} />}
              {tool === 'crop' && <CropControls ed={ed} />}
              {tool === 'trim' && (
                <button className="max-w-md text-left text-sm" disabled={!trimInfo(ed).can} onClick={ed.toggleTrim}>
                  <b>{trimInfo(ed).label}</b> · <span className="text-white/60">{trimInfo(ed).note}</span>
                </button>
              )}
              {stub && <p className="max-w-md text-sm text-white/60">{stub.stub}</p>}
            </div>
          )}
          <nav className="flex gap-1 rounded-full bg-white/[0.06] p-1">
            {row.map((t) => (
              <button
                key={t.id}
                onClick={() => setTool(tool === t.id ? null : t.id)}
                className={cn(
                  'flex w-20 flex-col items-center gap-1 rounded-full py-2 text-[11px] text-white/60 transition',
                  tool === t.id && 'bg-white/10 text-white',
                )}
              >
                <t.icon className="size-5" style={tool === t.id ? { color: BLUE } : undefined} />
                {t.label}
              </button>
            ))}
          </nav>
        </footer>
      )}

      <SaveDialog ed={ed} open={saving} onOpenChange={setSaving} />
    </div>
  )
}
