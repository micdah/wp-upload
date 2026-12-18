// The column's menus:
//
// - FolderContextMenu: right-click or the . key on a row (and the
//   `folders.context-menu` command for the folder you're viewing): New
//   subfolder, Rename, Move to…, Move up and Move down (reordering without a
//   drag), Colour… (Pro), Delete folder. On All files and Uncategorized it
//   offers only New folder.
// - ColorPicker: FileBird Pro's colours, nine swatches plus No colour; the
//   arrow keys walk the swatches.
// - OptionsMenu (⋯): Expand all, Collapse all, the count mode and, with Pro,
//   the folder sort, and the column's width presets (a resize without a drag).
//
// Menus return focus to the row (or button) they were opened from when
// they close with Esc, a click outside or a scroll; an item that moves focus
// itself (rename's input, a dialog) keeps it.

import { ActionIcon, Kbd, Menu, Popover, Tooltip } from '@mantine/core'
import {
  type CSSProperties,
  type KeyboardEvent,
  useLayoutEffect,
  useRef,
} from 'react'
import { useStore } from 'zustand'
import type { FolderRef } from '../../../../../shared/library-api'
import {
  coreStore,
  FOLDER_WIDTH,
  isCompactViewport,
  useCore,
} from '../../core/state'
import {
  ContextMenu,
  type ElementAnchor,
  PointTarget,
  refocusIfLost,
  useCloseOnNavigation,
  useCloseOnScroll,
  useFocusFirstItem,
  useMenuPoint,
} from '../../core/ui/contextMenu'
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ColorIcon,
  ColorNoneIcon,
  DeleteIcon,
  EditIcon,
  FolderPlusIcon,
  MoreIcon,
  MoveDownIcon,
  MoveIcon,
  MoveUpIcon,
} from '../../core/ui/icons'
import { ReasonMenuItem } from '../../core/ui/ReasonMenuItem'
import * as actions from './actions'
import classes from './Column.module.css'
import type { CountMode, FolderIndex, FolderSort } from './model'
import {
  folderUiStore,
  type RowRef,
  requestRowFocus,
  setCountMode,
  setFolderSort,
} from './store'
import { focusRowNow, treeApi } from './treeApi'

/** FileBird Pro's palette: nine colours. */
export const FOLDER_COLORS: readonly (readonly [string, string])[] = [
  ['Grey', '#8f8f8f'],
  ['Red', '#ff4d5e'],
  ['Orange', '#ff7a59'],
  ['Yellow', '#ffc82c'],
  ['Green', '#13ce66'],
  ['Teal', '#14b8a6'],
  ['Blue', '#1fb6ff'],
  ['Purple', '#7c5cff'],
  ['Pink', '#ff49db'],
]

/** A tree row as a menu's anchor: revealed first, as it may not be rendered. */
function rowAnchor(row: RowRef): ElementAnchor {
  return {
    element: () => treeApi()?.rowElement(row) ?? null,
    reveal: () => {
      treeApi()?.revealRow(row)
    },
  }
}

function isRealFolderRef(index: FolderIndex, row: FolderRef): row is number {
  return typeof row === 'number' && row !== 0 && index.byId.has(row)
}

export function FolderContextMenu({
  index,
  pro,
  colorsWritable,
  manualOrder,
}: {
  index: FolderIndex
  pro: boolean
  colorsWritable: boolean
  /** false while Pro sorts the folders by name: nothing to reorder */
  manualOrder: boolean
}) {
  const menu = useStore(folderUiStore, (state) => state.menu)
  const point = useMenuPoint(
    menu === null
      ? null
      : menu.anchor === 'row'
        ? rowAnchor(menu.row)
        : menu.anchor,
    menu,
  )
  // An item that moves focus itself (rename, a dialog) keeps it.
  const keepFocus = useRef(false)
  useFocusFirstItem(point, '[data-mm-folder-menu]')
  useCloseOnScroll(
    menu !== null && point !== null,
    '[data-mm-folder-menu]',
    () => {
      const row = folderUiStore.getState().menu?.row
      if (row === undefined) return
      folderUiStore.setState({ menu: null })
      // In place: scrolling the row back into view would undo the scroll.
      focusRowNow(row)
    },
  )
  useCloseOnNavigation(menu !== null, () =>
    folderUiStore.setState({ menu: null }),
  )
  if (!menu || !point) {
    return null
  }
  const row = menu.row
  const real = isRealFolderRef(index, row)
  const name = real ? (index.byId.get(row)?.name ?? '') : 'Folders'

  // Esc, or a click outside: a click on a tile or another row keeps focus
  // there.
  const close = () => {
    folderUiStore.setState({ menu: null })
    if (keepFocus.current) {
      keepFocus.current = false
      return
    }
    refocusIfLost(
      () => requestRowFocus(row),
      () => folderUiStore.getState().menu !== null,
    )
  }
  const run = (action: () => void) => () => {
    keepFocus.current = true
    folderUiStore.setState({ menu: null })
    action()
  }

  return (
    <ContextMenu
      point={point}
      onClose={close}
      label={real ? `Folder ${name}` : 'Folders'}
      marker='data-mm-folder-menu'
    >
      <Menu.Label>{name}</Menu.Label>
      {real ? (
        <>
          <Menu.Item
            leftSection={<FolderPlusIcon size={16} aria-hidden />}
            rightSection={<Kbd size='xs'>N</Kbd>}
            onClick={run(() => actions.startCreate(row))}
          >
            New subfolder
          </Menu.Item>
          <Menu.Item
            leftSection={<EditIcon size={16} aria-hidden />}
            rightSection={<Kbd size='xs'>R</Kbd>}
            onClick={run(() => actions.startRename(row))}
          >
            Rename
          </Menu.Item>
          <Menu.Item
            leftSection={<MoveIcon size={16} aria-hidden />}
            rightSection={<Kbd size='xs'>M</Kbd>}
            onClick={run(() => actions.moveFolderWithDialog(row))}
          >
            Move to…
          </Menu.Item>
          {([-1, 1] as const).map((step) => (
            <ReasonMenuItem
              key={step}
              reason={actions.folderStepRefusal(index, row, step, manualOrder)}
              leftSection={
                step < 0 ? (
                  <MoveUpIcon size={16} aria-hidden />
                ) : (
                  <MoveDownIcon size={16} aria-hidden />
                )
              }
              onClick={run(() => {
                requestRowFocus(row)
                void actions.moveFolderStep(row, step)
              })}
            >
              {step < 0 ? 'Move up' : 'Move down'}
            </ReasonMenuItem>
          ))}
          {pro && colorsWritable && (
            <Menu.Item
              leftSection={
                <ColorIcon
                  size={16}
                  aria-hidden
                  style={{
                    color: index.byId.get(row)?.color ?? undefined,
                  }}
                />
              }
              onClick={run(() => folderUiStore.setState({ colorPicker: row }))}
            >
              Colour…
            </Menu.Item>
          )}
          <Menu.Divider />
          <Menu.Item
            className={classes.dangerItem}
            leftSection={<DeleteIcon size={16} aria-hidden />}
            rightSection={<Kbd size='xs'>Del</Kbd>}
            onClick={run(() => void actions.confirmDeleteFolder(row))}
          >
            Delete folder
          </Menu.Item>
        </>
      ) : (
        <Menu.Item
          leftSection={<FolderPlusIcon size={16} aria-hidden />}
          rightSection={<Kbd size='xs'>N</Kbd>}
          onClick={run(() => actions.startCreate(0))}
        >
          New folder
        </Menu.Item>
      )}
    </ContextMenu>
  )
}

export function ColorPicker({ index }: { index: FolderIndex }) {
  const folderId = useStore(folderUiStore, (state) => state.colorPicker)
  const point = useMenuPoint(
    folderId === null ? null : rowAnchor(folderId),
    folderId,
  )
  const listRef = useRef<HTMLDivElement>(null)
  const folder = folderId === null ? undefined : index.byId.get(folderId)

  useLayoutEffect(() => {
    if (!point) return
    const frame = requestAnimationFrame(() => {
      const list = listRef.current
      const checked =
        list?.querySelector<HTMLElement>('[aria-checked="true"]') ??
        list?.querySelector<HTMLElement>('button')
      checked?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [point])
  useCloseOnScroll(
    folder !== undefined && point !== null,
    '[data-mm-folder-colors]',
    () => {
      const id = folderUiStore.getState().colorPicker
      if (id === null) return
      folderUiStore.setState({ colorPicker: null })
      focusRowNow(id)
    },
  )

  if (folderId === null || !folder || !point) {
    return null
  }
  const close = (refocus: boolean) => {
    folderUiStore.setState({ colorPicker: null })
    if (refocus) {
      requestRowFocus(folderId)
    }
  }
  const choose = (color: string | null) => {
    close(true)
    void actions.setFolderColor(folderId, color)
  }
  // ←/→ (and ↑/↓) walk the swatches like a menu.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const steps: Record<string, number> = {
      ArrowRight: 1,
      ArrowDown: 1,
      ArrowLeft: -1,
      ArrowUp: -1,
    }
    const step = steps[event.key]
    if (step === undefined) return
    event.preventDefault()
    const buttons = [
      ...(listRef.current?.querySelectorAll<HTMLElement>('button') ?? []),
    ]
    const at = buttons.indexOf(document.activeElement as HTMLElement)
    buttons[(at + step + buttons.length) % buttons.length]?.focus()
  }

  return (
    <Popover
      opened
      onClose={() => close(true)}
      position='bottom-start'
      withinPortal
      shadow='md'
      returnFocus={false}
      trapFocus
    >
      <Popover.Target>
        <PointTarget point={point} />
      </Popover.Target>
      <Popover.Dropdown p='xs' data-mm-folder-colors=''>
        <div
          ref={listRef}
          role='menu'
          aria-label={`Colour of “${folder.name}”`}
          className={classes.colorMenu}
          onKeyDown={onKeyDown}
        >
          <div className={classes.colorTitle} aria-hidden>
            Colour of “{folder.name}”
          </div>
          <button
            type='button'
            role='menuitemradio'
            aria-checked={folder.color === null}
            className={classes.colorNone}
            onClick={() => choose(null)}
          >
            <ColorNoneIcon size={16} aria-hidden />
            No colour
          </button>
          <div className={classes.swatches}>
            {FOLDER_COLORS.map(([label, value]) => (
              <Tooltip key={value} label={label} openDelay={300} withinPortal>
                <button
                  type='button'
                  role='menuitemradio'
                  aria-checked={folder.color === value}
                  aria-label={label}
                  className={classes.swatch}
                  style={{ '--folder-color': value } as CSSProperties}
                  onClick={() => choose(value)}
                >
                  {folder.color === value && (
                    <CheckIcon size={14} stroke={2.5} aria-hidden />
                  )}
                </button>
              </Tooltip>
            ))}
          </div>
        </div>
      </Popover.Dropdown>
    </Popover>
  )
}

function asRadioItem(element: HTMLElement | null): void {
  element?.setAttribute('role', 'menuitemradio')
}

function Radio({ on }: { on: boolean }) {
  return on ? (
    <CheckIcon size={16} aria-hidden />
  ) : (
    <span className={classes.radioSpacer} aria-hidden />
  )
}

/** The column's width presets; dragging the resizer sets any width between. */
const WIDTHS: readonly (readonly [string, number])[] = [
  ['Column width: narrow', FOLDER_WIDTH.min],
  ['Column width: default', FOLDER_WIDTH.default],
  ['Column width: wide', 400],
]

export function OptionsMenu({ pro }: { pro: boolean }) {
  const countMode = useStore(folderUiStore, (state) => state.countMode)
  const sort = useStore(folderUiStore, (state) => state.sort)
  const width = useCore((state) => state.panels.folderWidth)
  // Below 900 px the column is a drawer of fixed width.
  const compact = useCore((state) => isCompactViewport(state.viewport))
  const radio = (on: boolean) => ({
    // Mantine's Menu.Item always renders role="menuitem"; these are radio
    // items, so the role is corrected on the DOM
    // node. Mantine's arrow keys find items by [data-menu-item], not role.
    ref: asRadioItem,
    'aria-checked': on,
    leftSection: <Radio on={on} />,
  })
  const counts: [CountMode, string][] = [
    ['direct', 'Count files in the folder only'],
    ['nested', 'Count files in subfolders too'],
  ]
  const sorts: [FolderSort, string][] = [
    ['manual', 'Sort folders: manual order'],
    ['name-asc', 'Sort folders: name A–Z'],
    ['name-desc', 'Sort folders: name Z–A'],
  ]
  return (
    <Menu
      position='bottom-end'
      withinPortal
      shadow='md'
      withInitialFocusPlaceholder={false}
    >
      <Menu.Target>
        <Tooltip label='Folder options' openDelay={400} withinPortal>
          <ActionIcon
            type='button'
            variant='subtle'
            color='gray'
            aria-label='Folder options'
            className={classes.headerButton}
          >
            <MoreIcon size={18} stroke={1.75} aria-hidden />
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown aria-label='Folder options'>
        <Menu.Item
          leftSection={<ChevronDownIcon size={16} aria-hidden />}
          onClick={() => actions.expandAll()}
        >
          Expand all
        </Menu.Item>
        <Menu.Item
          leftSection={<ChevronUpIcon size={16} aria-hidden />}
          onClick={() => actions.collapseAll()}
        >
          Collapse all
        </Menu.Item>
        <Menu.Divider />
        {counts.map(([mode, label]) => (
          <Menu.Item
            key={mode}
            {...radio(countMode === mode)}
            onClick={() => setCountMode(mode)}
          >
            {label}
          </Menu.Item>
        ))}
        {!compact && (
          <>
            <Menu.Divider />
            {WIDTHS.map(([label, value]) => (
              <Menu.Item
                key={value}
                {...radio(width === value)}
                onClick={() => coreStore.getState().setFolderWidth(value)}
              >
                {label}
              </Menu.Item>
            ))}
          </>
        )}
        {pro && (
          <>
            <Menu.Divider />
            {sorts.map(([value, label]) => (
              <Menu.Item
                key={value}
                {...radio(sort === value)}
                onClick={() => setFolderSort(value)}
              >
                {label}
              </Menu.Item>
            ))}
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  )
}
