// The full-window drop overlay (system.md §1): while files are dragged over
// the window it names where they will go and gives the site's limits.
//
// The entry's window listener (index.tsx) decides when a file drag is on:
// it sees every `dragover`, ignores tile drags (no files) and drags over a
// local drop zone (`[data-mm-drop-zone]`, B1's Replace), and ends the drag
// on drop or once `dragover` stops (the pointer left the window, or the
// drag was cancelled), which works the same in every browser. The drop
// itself is handled and claimed there too.
//
// Purely visual (aria-hidden, no pointer events): its text goes to the live
// region when it appears.

import { useEffect } from 'react'
import { useFolderTree } from '../../core/data/folderTree'
import { useCan } from '../../core/perms'
import { useCore } from '../../core/state'
import { announce } from '../../core/ui/announce'
import { AlertIcon, UploadArtIcon } from '../../core/ui/icons'
import { useUrlState } from '../../core/url/useUrlState'
import classes from './DropOverlay.module.css'
import { useFileDrag } from './drag'
import { destinationOf, limitsHint } from './files'

interface Text {
  title: string
  hint: string
  blocked: boolean
}

function useOverlayText(): Text {
  const allowed = useCan('upload')
  const folder = useUrlState((state) => state.folder)
  const filebird = useCore((state) =>
    Boolean(state.bootstrap?.site?.filebird?.active),
  )
  const upload = useCore((state) => state.bootstrap?.site?.upload ?? null)
  const tree = useFolderTree({ enabled: filebird })
  if (!allowed.ok) {
    return allowed.code === 'offline'
      ? {
          title: 'Uploads are paused while WordPress is unreachable',
          hint: 'Try again when the connection is back.',
          blocked: true,
        }
      : {
          title: 'Uploads aren’t possible',
          hint: allowed.reason,
          blocked: true,
        }
  }
  const destination = destinationOf(folder, filebird)
  const name =
    destination > 0
      ? (tree.data?.folders.find((entry) => entry.id === destination)?.name ??
        'this folder')
      : folder === 'all'
        ? 'All files'
        : 'Uncategorized'
  const hint = limitsHint(upload)
  return {
    title: `Drop to upload to “${name}”`,
    hint:
      folder === 'trash'
        ? `The Trash takes no new files, so they go to Uncategorized. ${hint}`
        : hint,
    blocked: false,
  }
}

function Overlay() {
  const text = useOverlayText()
  useEffect(() => {
    announce(text.title)
  }, [text.title])
  const Icon = text.blocked ? AlertIcon : UploadArtIcon
  return (
    <div
      className={classes.overlay}
      data-blocked={text.blocked || undefined}
      data-mm-drop-overlay=''
      aria-hidden
    >
      <div className={classes.target}>
        <Icon size={48} stroke={1.5} aria-hidden />
        <span className={classes.title}>{text.title}</span>
        {text.hint && <span className={classes.hint}>{text.hint}</span>}
      </div>
    </div>
  )
}

export default function DropOverlay() {
  return useFileDrag() ? <Overlay /> : null
}
