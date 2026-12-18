// The sheet and the palette, one lazy chunk.

import type { Shown } from './index'
import { Palette } from './Palette'
import { Sheet } from './Sheet'

export default function Dialogs({
  open,
  set,
}: {
  open: Shown
  set: (open: Shown | null) => void
}) {
  const Dialog = open === 'sheet' ? Sheet : Palette
  return <Dialog close={() => set(null)} />
}
