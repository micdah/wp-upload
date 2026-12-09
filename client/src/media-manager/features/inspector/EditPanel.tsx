// The Edit tab's body: the image editor's panel (track B1), which the editor
// feature registers at start-up (`registerEditPanel`, bridge.ts). Empty
// until it has.

import { useBridge } from './bridge'

export function EditPanel({ ids }: { ids: readonly number[] }) {
  const Registered = useBridge((state) => state.editPanel)
  return Registered ? <Registered ids={ids} /> : null
}
