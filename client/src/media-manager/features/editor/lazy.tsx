// Everything the editor loads lazily, as one chunk (index.tsx): the Edit
// tab's body (Panel) and the editor layer (canvas, commands).

import EditorLayer from './Layer'
import EditTab from './Panel'

export default function EditorPart({ ids }: { ids?: readonly number[] }) {
  return ids ? <EditTab ids={ids} /> : <EditorLayer />
}
