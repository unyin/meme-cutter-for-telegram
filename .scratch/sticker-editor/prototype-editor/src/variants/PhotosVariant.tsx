// PROTOTYPE (TKT-9) variant A: Apple Photos / Preview layout in Telegram's dark colours. Top toolbar,
// canvas fills the middle, Suggestion choices in a bottom bar, Adjust opens a right-hand inspector.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { StickerStage } from '@/editor/StickerStage'
import {
  CROP_HELP, CanvasControls, CropControls, ImagePicker, ImportNotice, OutputSwitch, PositionControls, SNAP_HELP, SaveDialog, ScaleControls, tools, trimInfo,
} from '@/editor/controls'
import type { Editor } from '@/editor/useEditor'
import { cn } from '@/lib/utils'

export const name = 'Photos layout, Telegram colours'

const BLUE = '#3390ec'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 px-4 py-4">
      <h3 className="text-[11px] font-semibold tracking-wide text-white/40 uppercase">{title}</h3>
      {children}
    </section>
  )
}

export function PhotosVariant({ ed }: { ed: Editor }) {
  const { s } = ed
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const editing = s.phase === 'edit'
  const trim = trimInfo(ed)

  return (
    <div className="dark flex h-screen flex-col bg-[#0f0f10] text-white">
      {/* window toolbar */}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-white/10 bg-[#17171a] px-4">
        <div className="flex gap-1.5 pr-2">
          <span className="size-3 rounded-full bg-[#ff5f57]" />
          <span className="size-3 rounded-full bg-[#febc2e]" />
          <span className="size-3 rounded-full bg-[#28c840]" />
        </div>
        <ImagePicker ed={ed} className="text-white/80 [&_select]:border-white/15" />
        <div className="flex-1" />
        <OutputSwitch ed={ed} />
        <div className="flex-1" />
        {editing && <Button variant="ghost" size="sm" onClick={ed.resetToSuggestion}>Revert to Suggestion</Button>}
        <Button size="sm" className="text-white" style={{ background: BLUE }} disabled={!s.source} onClick={() => setSaving(true)}>Save…</Button>
      </header>

      <div className="flex min-h-0 flex-1">
        <main className="relative min-w-0 flex-1">
          {s.source ? <StickerStage ed={ed} theme="dark" accent={BLUE} /> : (
            <div className="grid h-full place-items-center">
              {s.notice ? <ImportNotice ed={ed} dark /> : (
                <div className="rounded-2xl border-2 border-dashed border-white/15 px-16 py-12 text-center text-white/40">
                  Pick a test meme or open a file<br /><span className="text-xs">(drop target in the real app)</span>
                </div>
              )}
            </div>
          )}
          {editing && <p className="absolute top-3 left-1/2 -translate-x-1/2 text-xs whitespace-nowrap text-white/40">{s.cropDraft ? CROP_HELP : SNAP_HELP}</p>}
        </main>

        {/* inspector: only while adjusting */}
        <aside className={cn('w-80 shrink-0 overflow-y-auto border-l border-white/10 bg-[#17171a] transition-[margin] duration-200', editing ? 'mr-0' : '-mr-80')}>
          {s.source && <>
          <Section title="Canvas"><CanvasControls ed={ed} /></Section>
          <Separator />
          <Section title="Size"><ScaleControls ed={ed} /></Section>
          <Separator />
          <Section title="Position"><PositionControls ed={ed} /></Section>
          <Separator />
          <Section title="Tools">
            <div className="grid grid-cols-2 gap-2">
              {tools.map((t) => (
                <Button
                  key={t.id}
                  variant={t.id === 'trim' && trim.can && s.trimmed ? 'secondary' : 'outline'}
                  size="sm"
                  className={cn('justify-start', t.id === 'trim' && !trim.can && 'opacity-60')}
                  onClick={() => {
                    if (t.id === 'trim') { if (trim.can) ed.toggleTrim(); setNote(trim.note) }
                    else setNote('stub' in t ? t.stub : null)
                  }}
                >
                  <t.icon className="size-3.5" /> {t.id === 'trim' ? trim.label : t.label}
                </Button>
              ))}
            </div>
            <CropControls ed={ed} />
            {note && <p className="text-xs text-white/50">{note}</p>}
          </Section>
          </>}
        </aside>
      </div>

      {/* Suggestion bar */}
      {s.phase === 'suggestion' && (
        <footer className="flex h-20 shrink-0 items-center justify-center gap-3 border-t border-white/10 bg-[#17171a]">
          <span className="mr-4 text-sm text-white/50">
            Suggestion: {s.canvas.w} × {s.canvas.h} · {s.scale.toFixed(2)}%
          </span>
          <Button variant="outline" onClick={ed.manual}>Manual</Button>
          <Button variant="outline" onClick={ed.adjust}>Adjust</Button>
          <Button className="text-white" style={{ background: BLUE }} onClick={() => setSaving(true)}>Confirm</Button>
        </footer>
      )}

      <SaveDialog ed={ed} open={saving} onOpenChange={setSaving} />
    </div>
  )
}
