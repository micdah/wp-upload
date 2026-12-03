// The toolbar's folder breadcrumb (D91, interaction-spec §6) at 600 px and
// wider; the phone has its own (features/phone). Ancestors open their folder
// as the tree does (replace, D16, through the URL guards); the current folder
// is the last segment. When the path doesn't fit, the top ancestors after
// "All files" collapse into a "…" menu, then the first and last segments
// shrink with an ellipsis, so the toolbar never wraps.

import { Menu } from '@mantine/core'
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useKeyLayer } from '../../core/keymap/layers'
import { useCore } from '../../core/state'
import { announce } from '../../core/ui/announce'
import { ChevronRightIcon, FolderIcon } from '../../core/ui/icons'
import { noSelectProps } from '../../core/ui/noSelect'
import { urlStore, useUrlState } from '../../core/url/useUrlState'
import classes from './Breadcrumb.module.css'
import {
  type Crumb,
  collapseTrail,
  folderTrail,
  maxHidden,
  showingMessage,
} from './model'
import { useCachedFolderTree } from './useCachedFolderTree'

function Separator() {
  return (
    <ChevronRightIcon size={14} className={classes.separator} aria-hidden />
  )
}

function Current({
  crumb,
  focusRef,
}: {
  crumb: Crumb
  focusRef: RefObject<HTMLSpanElement | null>
}) {
  return (
    // Focusable from script only: where focus lands after a segment opens.
    <span
      ref={focusRef}
      className={classes.current}
      aria-current='page'
      tabIndex={-1}
    >
      {crumb.name}
    </span>
  )
}

function Segment({
  crumb,
  onOpen,
}: {
  crumb: Crumb
  onOpen: (crumb: Crumb) => void
}) {
  return (
    <button
      type='button'
      className={classes.segment}
      onClick={() => onOpen(crumb)}
    >
      {crumb.name}
    </button>
  )
}

function HiddenMenu({
  crumbs,
  onOpen,
}: {
  crumbs: Crumb[]
  onOpen: (crumb: Crumb) => void
}) {
  const [opened, setOpened] = useState(false)
  // Esc closes the menu, not what is under it (A2's deviation for Mantine).
  useKeyLayer('breadcrumb-menu', () => setOpened(false), opened)
  return (
    <Menu
      opened={opened}
      onChange={setOpened}
      position='bottom-start'
      withinPortal
      withInitialFocusPlaceholder={false}
      returnFocus
    >
      <Menu.Target>
        <button
          type='button'
          className={`${classes.segment} ${classes.more}`}
          aria-label='Show hidden folders'
        >
          …
        </button>
      </Menu.Target>
      <Menu.Dropdown>
        {crumbs.map((crumb) => (
          <Menu.Item
            key={String(crumb.ref)}
            className={classes.item}
            leftSection={<FolderIcon size={16} aria-hidden />}
            onClick={() => onOpen(crumb)}
          >
            {crumb.name}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  )
}

function overflowing(element: HTMLElement): boolean {
  return element.scrollWidth > element.clientWidth
}

function Trail({ trail }: { trail: Crumb[] }) {
  const list = useRef<HTMLOListElement>(null)
  const current = useRef<HTMLSpanElement>(null)
  const focusCurrent = useRef(false)
  const key = trail.map((crumb) => `${crumb.ref}:${crumb.name}`).join('/')
  // How many segments are collapsed, for this trail; a new one starts over.
  const [fit, setFit] = useState({ key, hidden: 0 })
  if (fit.key !== key) {
    setFit({ key, hidden: 0 })
  }
  const hidden = fit.key === key ? fit.hidden : 0
  const max = maxHidden(trail)

  // Collapse one more segment per pass until the segments fit (before
  // paint). At the most, the segments may shrink instead (data-squeezed).
  useLayoutEffect(() => {
    const element = list.current
    if (element && hidden < max && overflowing(element)) {
      setFit({ key, hidden: hidden + 1 })
    }
  })

  // A wider or narrower toolbar starts over; anything else that changes the
  // list's room (another toolbar control) measures again.
  useEffect(() => {
    const element = list.current
    const toolbar = element?.closest('header')
    if (!element || !toolbar) {
      return
    }
    let width = toolbar.clientWidth
    const observer = new ResizeObserver(() => {
      const resized = toolbar.clientWidth !== width
      width = toolbar.clientWidth
      setFit((state) => ({ ...state, hidden: resized ? 0 : state.hidden }))
    })
    observer.observe(toolbar)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // After a segment opened its folder: the next commit shows it.
  useEffect(() => {
    if (focusCurrent.current) {
      focusCurrent.current = false
      current.current?.focus({ preventScroll: true })
    }
  })

  const open = (crumb: Crumb) => {
    const url = urlStore()
    url.navigate({ folder: crumb.ref, item: null })
    // A guard (unsaved edits, D86) may hold it.
    if (url.get().folder === crumb.ref) {
      focusCurrent.current = true
      announce(showingMessage(crumb))
    }
  }

  const collapsed = collapseTrail(trail, hidden)
  const last = collapsed.rest.length - 1
  return (
    <ol
      ref={list}
      className={classes.list}
      data-squeezed={hidden >= max || undefined}
      title={trail.map((crumb) => crumb.name).join(' › ')}
    >
      {trail.length === 1 ? (
        <li className={classes.crumb}>
          <Current crumb={collapsed.first} focusRef={current} />
        </li>
      ) : (
        <>
          <li className={classes.crumb}>
            <Segment crumb={collapsed.first} onOpen={open} />
          </li>
          {collapsed.hidden.length > 0 && (
            <li className={`${classes.crumb} ${classes.fixed}`}>
              <Separator />
              <HiddenMenu crumbs={collapsed.hidden} onOpen={open} />
            </li>
          )}
          {collapsed.rest.map((crumb, index) => (
            <li key={String(crumb.ref)} className={classes.crumb}>
              <Separator />
              {index === last ? (
                <Current crumb={crumb} focusRef={current} />
              ) : (
                <Segment crumb={crumb} onOpen={open} />
              )}
            </li>
          ))}
        </>
      )}
    </ol>
  )
}

/** The current folder's path, in the toolbar after the wordmark. */
export function FolderBreadcrumb() {
  const phone = useCore((state) => state.viewport === 'phone')
  const hasFolders = useCore((state) =>
    Boolean(state.bootstrap?.site?.filebird?.active),
  )
  const folder = useUrlState((state) => state.folder)
  const tree = useCachedFolderTree()
  if (phone) {
    return null
  }
  // Without FileBird there are no folders: the library, or the Trash.
  const shown = hasFolders || folder === 'trash' ? folder : 'all'
  return (
    <nav aria-label='Folder path' className={classes.nav} {...noSelectProps}>
      <Trail trail={folderTrail(shown, tree)} />
    </nav>
  )
}
