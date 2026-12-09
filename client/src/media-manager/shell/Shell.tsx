// The app shell (interaction-spec §6): "stable chrome, changing centre".
//
//   toolbar ─────────────────────────────────────────────
//   banners (system feature) ────────────────────────────
//   folders │ centre: filter bar + stack            │ inspector
//   column  │   grid (or Trash view), inert under   │ (rail +
//   (resize,│   detail/editor; overlay layers for    │ panel)
//   collapse│   peek, detail; the editor's layer     │
//           │   covers the filter bar too           │
//
// Breakpoints (system.md §5): ≥ 1200 everything; 900–1199 the inspector
// starts collapsed; < 900 the folder column becomes a drawer and the
// inspector an overlay sheet, both over a tap-to-close scrim, so neither
// re-lays the grid; < 600 the inspector is a bottom sheet with a grab handle
// and detail is full screen (Shell.module.css, features/phone).
//
// While the editor is open (`data-overlay="editor"`), the toolbar, the folder
// column, the filter bar and detail fade and go inert; the inspector stays
// live, because the tools are there (inspector.md §6).
//
// The feature components come from features/*/index.tsx; each decides for
// itself whether it renders (e.g. DetailOverlay when `?item=` is set).

import { useEffect, useRef, useState } from 'react'
import { installRuntime } from '../app/runtime'
import { useTrackCurrentCollection } from '../core/collection/hooks'
import { useRevPolling } from '../core/data/rev'
import { MediaDragPreview } from '../core/dnd/MediaDragPreview'
import {
  coreStore,
  isCompactViewport,
  isFoldersOpen,
  isInspectorOpen,
  useCore,
} from '../core/state'
import { useUrlState } from '../core/url/useUrlState'
import { CommandLayer } from '../features/command-ui'
import { DetailOverlay } from '../features/detail'
import { EditorOverlay } from '../features/editor'
import { FilterBar } from '../features/filters'
import { FolderColumn } from '../features/folders'
import { GridView } from '../features/grid'
import { InspectorPanel } from '../features/inspector'
import { PeekOverlay } from '../features/peek'
import { PhoneChrome, SheetHandle } from '../features/phone'
import { SystemBanners } from '../features/system'
import { TrashView } from '../features/trash'
import { UploadLayer } from '../features/upload'
import { FolderResizer } from './FolderResizer'
import classes from './Shell.module.css'
import { Toolbar } from './Toolbar'
import {
  useFolderDrawerLayer,
  useInspectorSheetLayer,
} from './useFolderDrawerLayer'
import { useViewportTracking } from './useViewport'

export function Shell() {
  useViewportTracking()
  useEffect(() => installRuntime(), [])
  // Publishes the collection for commands (select all, detail stepping).
  useTrackCurrentCollection()
  // The one rev poll (15 s while visible; backs off while offline). A new
  // rev invalidates what changed elsewhere (core/data/invalidate.ts).
  useRevPolling()

  const viewport = useCore((state) => state.viewport)
  const compact = isCompactViewport(viewport)
  const hasFolders = useCore((state) =>
    Boolean(state.bootstrap?.site?.filebird?.active),
  )
  const foldersOpen = useCore(isFoldersOpen) && hasFolders
  const folderWidth = useCore((state) => state.panels.folderWidth)
  const inspectorOpen = useCore(isInspectorOpen)
  const overlay = useCore((state) => state.overlay)
  const detailOpen = useUrlState((state) => state.item !== null)
  const inTrash = useUrlState((state) => state.folder === 'trash')
  const [resizing, setResizing] = useState(false)
  const folderColumn = useRef<HTMLElement>(null)
  const inspector = useRef<HTMLElement>(null)

  // Below 900 px the folder drawer and inspector sheet cover the centre, so
  // Esc closes them first; closing gives focus back to their opener.
  useFolderDrawerLayer(compact && foldersOpen, folderColumn)
  useInspectorSheetLayer(compact && inspectorOpen, inspector)

  const editing = overlay === 'editor'
  // The drawer would sit over the canvas, inert and without a scrim.
  useEffect(() => {
    if (editing && compact) coreStore.getState().setFoldersOpen(false)
  }, [editing, compact])
  const gridInert = detailOpen || editing
  // A phone's detail covers the toolbar and filter bar too.
  const chromeInert = editing || (detailOpen && viewport === 'phone')
  // Under the drawer's or sheet's scrim (< 900 px) the centre is out of
  // reach, for keys and assistive tech too; the toolbar stays. Not while
  // editing: the canvas (centre) and its tools (inspector) work together.
  const scrimmed = compact && !editing && (foldersOpen || inspectorOpen)

  return (
    <div
      className={classes.app}
      data-mm-app=''
      data-viewport={viewport}
      data-folders={hasFolders ? (foldersOpen ? 'open' : 'closed') : 'none'}
      data-inspector={inspectorOpen ? 'open' : 'closed'}
      data-detail={detailOpen ? 'open' : 'closed'}
      data-overlay={overlay ?? undefined}
      data-resizing={resizing || undefined}
      style={{ '--folders-w': `${folderWidth}px` } as React.CSSProperties}
    >
      <Toolbar inert={chromeInert} />
      <div className={classes.banners}>
        <SystemBanners />
      </div>

      {hasFolders && (
        <aside
          ref={folderColumn}
          className={classes.folders}
          aria-label='Folders'
          inert={!foldersOpen || editing}
        >
          <FolderColumn />
        </aside>
      )}
      {/* Outside the column, which clips: its target reaches into the
          grid's gutter. */}
      {hasFolders && !compact && foldersOpen && !editing && (
        <FolderResizer onResizing={setResizing} />
      )}

      <main className={classes.center} aria-label='Media' inert={scrimmed}>
        <div className={classes.filters} inert={chromeInert}>
          <FilterBar />
        </div>
        <div className={classes.stack}>
          <div className={classes.gridLayer} inert={gridInert}>
            {inTrash ? <TrashView /> : <GridView />}
          </div>
          <div className={classes.layer} data-mm-layer='peek'>
            <PeekOverlay />
          </div>
          <div className={classes.layer} data-mm-layer='detail' inert={editing}>
            <DetailOverlay />
          </div>
        </div>
        <div className={classes.layer} data-mm-layer='editor'>
          <EditorOverlay />
        </div>
      </main>

      <aside
        ref={inspector}
        className={classes.inspector}
        aria-label='Inspector'
      >
        <SheetHandle />
        <InspectorPanel />
      </aside>

      {scrimmed && (
        <div
          className={classes.scrim}
          aria-hidden
          onClick={() => {
            coreStore.getState().setFoldersOpen(false)
            coreStore.getState().setInspectorOpen(false)
          }}
        />
      )}

      <UploadLayer />
      <CommandLayer />
      <PhoneChrome />
      <MediaDragPreview />
    </div>
  )
}
