// The item menu (index.tsx opens it). Each row runs the same command as its
// key or button, with the menu's own ids where the command takes them, so
// it behaves as they do. A row stays visible when it can't run, off with its
// reason (ADR 0011): the command's, the menu's (menuRows), or the first
// refusal when no item may take the action.
//
// It returns focus to the tile (or detail) on Esc, a click outside or a
// scroll; a choice focuses the tile first, so a dialog it opens returns there.

import { Menu } from '@mantine/core'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useMemo, useRef } from 'react'
import { useStore } from 'zustand'
import { IMAGE_LIKE_KINDS } from '../../../../../shared/library-api'
import { centerApi } from '../../core/collection/centerApi'
import { getCurrentCollection, useItem } from '../../core/collection/hooks'
import { runCommand } from '../../core/commands/registry'
import { useCommand } from '../../core/commands/useCommand'
import { useFolderTree } from '../../core/data/folderTree'
import { cachedItem } from '../../core/data/items'
import { isMacPlatform } from '../../core/keymap/bindings'
import { useKeyLayer } from '../../core/keymap/layers'
import { can, type PermAction } from '../../core/perms'
import { coreStore, isInspectorOpen, useCore } from '../../core/state'
import { CommandMenuItem } from '../../core/ui/CommandMenuItem'
import { copyUrl } from '../../core/ui/clipboard'
import {
  ContextMenu,
  type MenuAnchor,
  type Point,
  refocusIfLost,
  useCloseOnNavigation,
  useCloseOnScroll,
  useFocusFirstItem,
  useMenuPoint,
} from '../../core/ui/contextMenu'
import {
  AltIcon,
  CopyIcon,
  CropIcon,
  DeleteIcon,
  DeletePermanentlyIcon,
  DetailsIcon,
  DownloadIcon,
  ExternalLinkIcon,
  MoveIcon,
  OpenIcon,
  PeekIcon,
  RemoveFromFolderIcon,
  RestoreIcon,
} from '../../core/ui/icons'
import { ReasonMenuItem } from '../../core/ui/ReasonMenuItem'
import { urlStore, useUrlState } from '../../core/url/useUrlState'
import { daysLeftLabel } from '../trash/model'
import { type MenuRow, menuName, menuRows, type RowId } from './model'
import { closeItemMenu, type ItemMenu, itemMenuStore } from './store'

const MENU = '[data-mm-item-menu]'

/** How long to wait for detail to open and take focus before the edit step. */
const MAX_DETAIL_FRAMES = 120

function stageCentre(rect: DOMRect): Point {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

function anchorOf(menu: ItemMenu): MenuAnchor {
  if (typeof menu.anchor === 'object') return menu.anchor
  if (menu.anchor === 'stage') {
    return {
      element: () => document.querySelector('[data-mm-stage]'),
      place: stageCentre,
    }
  }
  return { element: () => openerElement(menu) }
}

/** The tile, filmstrip cell or detail region the menu was opened on. */
function openerElement(menu: ItemMenu): HTMLElement | null {
  switch (menu.origin) {
    case 'detail':
      return document.querySelector<HTMLElement>('[data-mm-detail]')
    case 'filmstrip':
      return document.querySelector<HTMLElement>(
        `[data-mm-film="${menu.focusId}"]`,
      )
    default:
      return centerApi.tileElement(menu.focusId)
  }
}

/** Focus back to where it was, without scrolling. */
function focusOpenerNow(menu: ItemMenu): void {
  const target = menu.returnTo?.isConnected
    ? menu.returnTo
    : openerElement(menu)
  target?.focus({ preventScroll: true })
}

/** Focus back to where it was, revealing the tile if it scrolled away. */
function refocusOpener(menu: ItemMenu): void {
  if (menu.origin === 'grid' || menu.origin === 'trash') {
    centerApi.focusTile(menu.focusId)
  } else {
    focusOpenerNow(menu)
  }
}

/**
 * Opens the item in detail, where the inspector shows it, then runs `then`
 * once detail has taken focus (it focuses itself when it mounts), so the
 * step's own focus isn't taken back.
 */
function openInDetailThen(id: number, then: () => void): void {
  if (!runCommand('detail.open', { id })) return
  let frames = 0
  const wait = () => {
    const shown = urlStore().get().item === id
    const region = document.querySelector('[data-mm-detail]')
    if (
      (shown && region?.contains(document.activeElement)) ||
      frames > MAX_DETAIL_FRAMES
    ) {
      if (shown) then()
      return
    }
    frames += 1
    requestAnimationFrame(wait)
  }
  requestAnimationFrame(wait)
}

/**
 * Steps detail to the item (replacing the history entry, like a filmstrip
 * click or ←/→), then runs `then` once it is on stage, where the inspector
 * shows it.
 */
function stepStageThen(id: number, then: () => void): void {
  if (urlStore().get().item !== id) {
    urlStore().openItem(id)
  }
  let frames = 0
  const wait = () => {
    const shown = urlStore().get().item === id
    if (shown || frames > MAX_DETAIL_FRAMES) {
      if (shown) then()
      return
    }
    frames += 1
    requestAnimationFrame(wait)
  }
  requestAnimationFrame(wait)
}

/** Opens the Edit tab; a menu row never collapses it, unlike `E`. */
function openEditTab(): void {
  const state = coreStore.getState()
  if (!(isInspectorOpen(state) && state.panels.inspectorTab === 'edit')) {
    runCommand('inspector.edit-image')
  }
}

/**
 * Why no item may take `action`, or null when one may (or isn't loaded:
 * the action checks each item again). Stops at the first that may.
 */
function refusalOf(
  client: QueryClient,
  action: PermAction,
  ids: readonly number[],
): string | null {
  let first: string | null = null
  for (const id of ids) {
    const item = cachedItem(client, id)
    if (!item) return null
    const verdict = can(action, item)
    if (verdict.ok) return null
    first ??= verdict.reason
  }
  return first
}

/** Items that may have alt text: image-like, or of a kind not known yet. */
function imageCount(client: QueryClient, ids: readonly number[]): number {
  const rows = getCurrentCollection()?.rows
  let count = 0
  for (const id of ids) {
    const index = rows ? rows.indexOf(id) : -1
    const kind =
      rows && index !== -1 ? rows.kindAt(index) : cachedItem(client, id)?.kind
    if (
      kind === undefined ||
      (IMAGE_LIKE_KINDS as readonly string[]).includes(kind)
    ) {
      count += 1
    }
  }
  return count
}

const ICONS: Record<RowId, ReactNode> = {
  open: <OpenIcon size={16} aria-hidden />,
  peek: <PeekIcon size={16} aria-hidden />,
  details: <DetailsIcon size={16} aria-hidden />,
  alt: <AltIcon size={16} aria-hidden />,
  'edit-image': <CropIcon size={16} aria-hidden />,
  download: <DownloadIcon size={16} aria-hidden />,
  'copy-url': <CopyIcon size={16} aria-hidden />,
  'wp-admin': <ExternalLinkIcon size={16} aria-hidden />,
  move: <MoveIcon size={16} aria-hidden />,
  remove: <RemoveFromFolderIcon size={16} aria-hidden />,
  trash: <DeleteIcon size={16} aria-hidden />,
  delete: <DeletePermanentlyIcon size={16} aria-hidden />,
  restore: <RestoreIcon size={16} aria-hidden />,
}

/** The permission each row's action needs per item. */
const PERMISSIONS: Partial<Record<RowId, PermAction>> = {
  details: 'edit-meta',
  alt: 'edit-meta',
  'edit-image': 'edit-image',
  download: 'download',
  'wp-admin': 'edit-meta',
  move: 'move-to-folder',
  remove: 'move-to-folder',
  trash: 'trash',
  delete: 'delete',
  restore: 'restore',
}

export default function ItemContextMenu() {
  const menu = useStore(itemMenuStore, (state) => state.menu)
  const point = useMenuPoint(menu === null ? null : anchorOf(menu), menu)
  useFocusFirstItem(point, MENU)
  useCloseOnScroll(menu !== null && point !== null, MENU, () => {
    const open = itemMenuStore.getState().menu
    if (open === null) return
    closeItemMenu()
    // In place: revealing the tile again would undo the scroll.
    focusOpenerNow(open)
  })
  // Esc before focus is in the menu closes it, not detail or the selection.
  useKeyLayer(
    'item-menu',
    () => {
      const open = itemMenuStore.getState().menu
      if (open === null) return
      closeItemMenu()
      refocusOpener(open)
    },
    menu !== null,
  )
  useCloseOnNavigation(menu !== null, closeItemMenu)
  if (!menu || !point) {
    return null
  }
  return <Dropdown key={menu.focusId} menu={menu} point={point} />
}

function Dropdown({ menu, point }: { menu: ItemMenu; point: Point }) {
  const { ids, origin, focusId, offTarget, ofSelection } = menu
  const client = useQueryClient()
  const count = ids.length
  const single = count === 1 ? focusId : null
  const tile = useItem(single, 'tile').item
  const full = useItem(origin === 'trash' ? null : single, 'full').item
  const item = full ?? tile

  const hasFolders = useCore(
    (state) => state.bootstrap?.site?.filebird?.active === true,
  )
  const trashOn = useCore((state) =>
    Boolean(state.bootstrap?.site?.trash.enabled),
  )
  const folder = useUrlState((state) =>
    typeof state.folder === 'number' && state.folder > 0 ? state.folder : null,
  )
  const inTrashView = useUrlState((state) => state.folder === 'trash')
  const { data: tree } = useFolderTree({
    enabled: hasFolders && folder !== null,
  })
  const folderName =
    folder === null
      ? null
      : (tree?.folders.find((entry) => entry.id === folder)?.name ?? '')
  const images = useMemo(() => imageCount(client, ids), [client, ids])

  const rows = menuRows({
    origin,
    count,
    images,
    folders: hasFolders,
    folder: folderName,
    toTrash: trashOn && origin !== 'trash' && !inTrashView && !item?.trash,
    offTarget,
    mac: isMacPlatform(),
  })

  // On the selection, commands act on it without ids (store.ts says why).
  const only = ofSelection ? undefined : { ids }
  const commands = {
    open: useCommand('detail.open', { id: focusId }),
    peek: useCommand('peek.toggle'),
    details: useCommand('inspector.edit-details'),
    alt: useCommand('inspector.focus-alt'),
    'edit-image': useCommand('inspector.edit-image', only),
    download: useCommand('items.download', only),
    move: useCommand('folders.move-to', only),
    remove: useCommand('folders.remove-from-folder', only),
    trash: useCommand('items.delete', only),
    delete: useCommand('items.delete', { ...only, permanent: true }),
    restore: useCommand('trash.restore', only),
  }

  // A choice decides where focus goes (Mantine still calls onClose).
  const chosen = useRef(false)
  // Esc or a click outside: a click on another tile keeps focus there.
  const close = () => {
    closeItemMenu()
    if (!chosen.current) {
      refocusIfLost(
        () => refocusOpener(menu),
        () => itemMenuStore.getState().menu !== null,
      )
    }
  }
  const run = (action: () => void) => () => {
    chosen.current = true
    closeItemMenu()
    focusOpenerNow(menu)
    action()
  }

  /**
   * The edit rows; off target they first show the item in detail: open it
   * (outside a selection), or step the stage there (a filmstrip cell).
   */
  const editStep = (step: () => void) =>
    !offTarget
      ? step
      : origin === 'filmstrip'
        ? () => stepStageThen(focusId, step)
        : () => openInDetailThen(focusId, step)
  const editSteps: Partial<Record<RowId, () => void>> = {
    details: editStep(() => runCommand('inspector.edit-details')),
    alt: editStep(() => runCommand('inspector.focus-alt')),
    'edit-image': editStep(openEditTab),
  }

  const render = (row: MenuRow) => {
    const icon = ICONS[row.id]
    const permission = PERMISSIONS[row.id]
    const refusal =
      row.reason ??
      (permission === undefined ? null : refusalOf(client, permission, ids))
    if (row.id === 'copy-url' || row.id === 'wp-admin') {
      const url =
        row.id === 'copy-url' ? (item?.url ?? null) : (full?.links.edit ?? null)
      // One element whether or not the URL is there yet: a row that changed
      // type when the item loads would be remounted, and drop its focus.
      return (
        <ReasonMenuItem
          key={row.id}
          reason={refusal ?? (url === null ? 'Still loading' : null)}
          leftSection={icon}
          onClick={run(() => {
            if (url === null) return
            if (row.id === 'copy-url') {
              void copyUrl(url)
            } else {
              window.open(url, '_blank', 'noopener')
            }
          })}
        >
          {row.label}
        </ReasonMenuItem>
      )
    }
    const edit = editSteps[row.id]
    // Off target an edit row's own command would act on the targets;
    // whether the item can be shown in detail is what counts.
    const command =
      edit && offTarget
        ? commands.open
        : commands[row.id as keyof typeof commands]
    return (
      <CommandMenuItem
        key={row.id}
        command={command}
        label={row.label}
        icon={icon}
        shortcut={row.shortcut}
        kbd
        danger={row.danger}
        refusal={refusal}
        onRun={run(edit ?? (() => command.run()))}
      />
    )
  }

  const filename = single === null ? null : (item?.filename ?? null)
  const daysLeft =
    origin === 'trash' ? daysLeftLabel(item?.trash?.daysLeft ?? null) : null
  const header =
    single === null
      ? menuName(count, null)
      : [filename ?? 'Loading…', daysLeft].filter(Boolean).join(' · ')

  return (
    <ContextMenu
      point={point}
      onClose={close}
      label={menuName(count, filename)}
      marker='data-mm-item-menu'
    >
      <Menu.Label>{header}</Menu.Label>
      {rows.map((entry, index) =>
        entry === 'divider' ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: dividers have no identity
          <Menu.Divider key={`divider-${index}`} />
        ) : (
          render(entry)
        ),
      )}
    </ContextMenu>
  )
}
