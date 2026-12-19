// PROTOTYPE (TKT-9): floating variant switcher. Never ships: rendered only in dev.
import { useEffect } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export function PrototypeSwitcher({ variants, current, onChange, status }: {
  variants: { key: string; name: string }[]
  current: string
  onChange: (key: string) => void
  status: string
}) {
  const i = Math.max(0, variants.findIndex((v) => v.key === current))
  const go = (d: number) => onChange(variants[(i + d + variants.length) % variants.length].key)

  // [ and ] cycle variants (arrow keys are taken: they nudge the content 1px)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, [contenteditable]')) return
      if (e.key === '[') go(-1)
      if (e.key === ']') go(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!import.meta.env.DEV) return null
  const v = variants[i]
  return (
    <div className="fixed bottom-3 left-3 z-[100] flex flex-col items-start gap-1">
      <div className="flex items-center gap-1 rounded-full bg-fuchsia-600 px-1 py-1 text-sm font-medium text-white shadow-xl ring-2 ring-white">
        <button className="grid size-7 place-items-center rounded-full hover:bg-white/20" onClick={() => go(-1)} title="Previous variant ([)">
          <ChevronLeft className="size-4" />
        </button>
        <span className="px-2 whitespace-nowrap">PROTOTYPE · {v.key} ({v.name})</span>
        <button className="grid size-7 place-items-center rounded-full hover:bg-white/20" onClick={() => go(1)} title="Next variant (])">
          <ChevronRight className="size-4" />
        </button>
      </div>
      <code className="rounded bg-black/75 px-2 py-0.5 text-[10px] whitespace-nowrap text-white">{status}</code>
    </div>
  )
}
