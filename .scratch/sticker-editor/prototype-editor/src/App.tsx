// PROTOTYPE (TKT-9): two editor layouts on one page, switched with ?variant=A|B.
import { useEffect, useState } from 'react'
import { useEditor } from '@/editor/useEditor'
import { stateLine, testImages } from '@/editor/controls'
import { PhotosVariant, name as photosName } from '@/variants/PhotosVariant'
import { TelegramVariant, name as telegramName } from '@/variants/TelegramVariant'
import { PrototypeSwitcher } from '@/prototype/PrototypeSwitcher'

const VARIANTS = [
  { key: 'A', name: photosName },
  { key: 'B', name: telegramName },
]

export default function App() {
  const ed = useEditor()
  const [variant, setVariant] = useState(() => new URLSearchParams(location.search).get('variant') ?? 'A')

  const change = (key: string) => {
    const u = new URL(location.href)
    u.searchParams.set('variant', key)
    history.replaceState(null, '', u)
    setVariant(key)
  }

  // dialogs render in a portal, so dark mode goes on <html>; both variants are dark now
  useEffect(() => { document.documentElement.classList.add('dark') }, [])

  // start with a real meme loaded so there is something to judge
  useEffect(() => {
    const first = testImages.find((i) => !i.name.includes('/'))
    if (first) ed.open(first.url, first.name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      {variant === 'B' ? <TelegramVariant ed={ed} /> : <PhotosVariant ed={ed} />}
      <PrototypeSwitcher variants={VARIANTS} current={variant} onChange={change} status={stateLine(ed)} />
    </>
  )
}
