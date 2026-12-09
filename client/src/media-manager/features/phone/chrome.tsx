// The phone chrome (< 600 px, system.md §5), a lazy chunk that loads only at
// phone width (index.tsx):
//
// - Breadcrumb: the brand mark and the current folder, where the wordmark
//   and the toolbar's view controls were;
// - MoreMenu: what the toolbar drops on a phone (the plugin update, sort,
//   layout, thumbnail size, Show/Hide info, theme, Log out), from the
//   commands and the URL;
// - SheetHandle: the inspector sheet's grab handle. A tap or a drag down
//   closes the sheet.

import { ActionIcon, Menu, useComputedColorScheme } from '@mantine/core'
import {
  type PointerEvent,
  type ReactNode,
  useId,
  useRef,
  useState,
} from 'react'
import { SORT_KEYS } from '../../../../../shared/library-api'
import { type CommandState, useCommand } from '../../core/commands/useCommand'
import { useKeyLayer } from '../../core/keymap/layers'
import { coreStore, isInspectorOpen, useCore } from '../../core/state'
import {
  CheckIcon,
  InfoIcon,
  JustifiedIcon,
  LogoutIcon,
  MoonIcon,
  MoreIcon,
  SquareIcon,
  SunIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from '../../core/ui/icons'
import { urlStore, useUrlState } from '../../core/url/useUrlState'
import { useCachedFolderTree } from '../breadcrumb/useCachedFolderTree'
import {
  PluginUpdateDialog,
  UPDATE_LABEL,
  UpdateIcon,
  usePluginUpdate,
} from '../system'
import { folderPath, SORT_LABELS } from './model'
import classes from './Phone.module.css'

/** The prototype's mark: a neon viewfinder frame (toolbar.js `brandMark`). */
function BrandMark() {
  const gradient = useId()
  return (
    <svg className={classes.mark} viewBox='0 0 20 20' aria-hidden>
      <defs>
        <linearGradient id={gradient} x1='0' y1='0' x2='1' y2='1'>
          <stop offset='0' stopColor='#5cefff' />
          <stop offset='.45' stopColor='#00e5ff' />
          <stop offset='1' stopColor='#0099ff' />
        </linearGradient>
      </defs>
      <rect
        x='1'
        y='1'
        width='18'
        height='18'
        rx='5'
        fill={`url(#${gradient})`}
      />
      <rect
        x='5'
        y='5'
        width='10'
        height='10'
        rx='2'
        fill='var(--surface-panel)'
      />
    </svg>
  )
}

// --- More menu ----------------------------------------------------------------

// --- The inspector sheet's handle ----------------------------------------------

/** Movement before a press counts as a drag (and its click is dropped). */
const DRAG_SLOP_PX = 6
/** A release past this share of the sheet's height closes it… */
const CLOSE_SHARE = 0.3
/** …and so does a flick down: this fast (px/ms) over at least FLICK_MIN_PX. */
const FLICK_SPEED = 0.5
const FLICK_MIN_PX = 24

interface Drag {
  sheet: HTMLElement
  pointerId: number
  startY: number
  dy: number
  /** The last move, for the release speed. */
  lastY: number
  lastTime: number
  speed: number
}

/**
 * Slides the sheet back up, or out and then closes it. The shell's sheet
 * rule has the transform transition (1 ms under reduced motion).
 */
/** The latest settle; an older one's timer must not close a reopened sheet. */
let settling = 0

function settle(
  sheet: HTMLElement,
  close: boolean,
  closeSheet: () => void,
): void {
  settling += 1
  const token = settling
  sheet.style.transition = ''
  if (!close) {
    sheet.style.transform = ''
    return
  }
  sheet.style.transform = 'translateY(100%)'
  const finish = (event?: TransitionEvent) => {
    // Its own transform only: transitionend bubbles from the content.
    if (
      event &&
      (event.target !== sheet || event.propertyName !== 'transform')
    ) {
      return
    }
    sheet.removeEventListener('transitionend', finish)
    if (token !== settling) return
    settling += 1
    closeSheet()
    sheet.style.transform = ''
  }
  sheet.addEventListener('transitionend', finish)
  // transitionend doesn't come when nothing moved (already at the bottom).
  setTimeout(finish, 400)
}

// --- The components ------------------------------------------------------------

const closeSheet = () => coreStore.getState().setInspectorOpen(false)

function Breadcrumb() {
  const folder = useUrlState((state) => state.folder)
  const tree = useCachedFolderTree()
  const path = folderPath(folder, tree)
  const current = path.at(-1)
  return (
    <div className={classes.crumb} title={path.join(' / ')}>
      <BrandMark />
      <span className={classes.path}>
        {path.length > 1 && (
          <span className={classes.parents}>
            {path.slice(0, -1).join(' / ')}
            {' / '}
          </span>
        )}
        <span className={classes.current}>{current}</span>
      </span>
    </div>
  )
}

function CommandItem({
  command,
  label,
  icon,
}: {
  command: CommandState
  label: string
  icon: ReactNode
}) {
  return (
    <Menu.Item
      className={classes.item}
      leftSection={icon}
      disabled={!command.enabled}
      onClick={() => command.run()}
    >
      {label}
    </Menu.Item>
  )
}

function SortItems() {
  const sort = useUrlState((state) => state.sort)
  const heading = useId()
  return (
    // A menu may only own items, groups and separators (axe's
    // aria-required-children). Mantine's items are always `menuitem`, so the
    // current order says so with aria-current, as the toolbar's sort menu.
    // biome-ignore lint/a11y/useSemanticElements: an ARIA menu group, not a fieldset
    <div role='group' aria-labelledby={heading}>
      <Menu.Label id={heading}>Sort by</Menu.Label>
      {SORT_KEYS.map((key) => (
        <Menu.Item
          key={key}
          className={classes.item}
          aria-current={sort === key || undefined}
          leftSection={
            <CheckIcon
              size={16}
              aria-hidden
              className={classes.check}
              data-shown={sort === key || undefined}
            />
          }
          // Replace, like every filter (D16).
          onClick={() => urlStore().navigate({ sort: key })}
        >
          {SORT_LABELS[key]}
        </Menu.Item>
      ))}
    </div>
  )
}

function MoreMenu() {
  const [opened, setOpened] = useState(false)
  // Esc while focus is still on the button closes the menu, not what is
  // under it (A2's deviation for Mantine menus).
  useKeyLayer('phone-more-menu', () => setOpened(false), opened)
  const inTrash = useUrlState((state) => state.folder === 'trash')
  const layout = useUrlState((state) => state.layout)
  const infoOpen = useCore(isInspectorOpen)
  const dark = useComputedColorScheme('dark') === 'dark'
  const toggleLayout = useCommand('grid.layout-toggle')
  const larger = useCommand('grid.density-step', { direction: 1 })
  const smaller = useCommand('grid.density-step', { direction: -1 })
  const info = useCommand('panels.toggle-inspector')
  const theme = useCommand('theme.toggle')
  const logout = useCommand('session.logout')
  const update = usePluginUpdate()
  const [updateOpen, setUpdateOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <Menu
        opened={opened}
        onChange={setOpened}
        position='bottom-end'
        width={240}
        withinPortal
        withInitialFocusPlaceholder={false}
        returnFocus
      >
        <Menu.Target>
          <ActionIcon
            ref={button}
            type='button'
            variant='subtle'
            color='gray'
            size='lg'
            className={classes.button}
            aria-label='More'
          >
            <MoreIcon size={20} aria-hidden />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown className={classes.menu}>
          {/* D94: the toolbar's update icon, on a phone. */}
          {update && (
            <>
              <Menu.Item
                className={classes.item}
                leftSection={<UpdateIcon size={16} aria-hidden />}
                onClick={() => setUpdateOpen(true)}
              >
                {UPDATE_LABEL}…
              </Menu.Item>
              <Menu.Divider />
            </>
          )}
          {/* The Trash has its own order (server-api.md §6). */}
          {!inTrash && (
            <>
              <SortItems />
              <Menu.Divider />
            </>
          )}
          <CommandItem
            command={toggleLayout}
            label={
              layout === 'justified' ? 'Square layout' : 'Justified layout'
            }
            icon={
              layout === 'justified' ? (
                <SquareIcon size={16} aria-hidden />
              ) : (
                <JustifiedIcon size={16} aria-hidden />
              )
            }
          />
          <CommandItem
            command={larger}
            label='Larger thumbnails'
            icon={<ZoomInIcon size={16} aria-hidden />}
          />
          <CommandItem
            command={smaller}
            label='Smaller thumbnails'
            icon={<ZoomOutIcon size={16} aria-hidden />}
          />
          <Menu.Divider />
          <CommandItem
            command={info}
            label={infoOpen ? 'Hide info' : 'Show info'}
            icon={<InfoIcon size={16} aria-hidden />}
          />
          <CommandItem
            command={theme}
            label={dark ? 'Light theme' : 'Dark theme'}
            icon={
              dark ? (
                <SunIcon size={16} aria-hidden />
              ) : (
                <MoonIcon size={16} aria-hidden />
              )
            }
          />
          <Menu.Divider />
          <CommandItem
            command={logout}
            label='Log out'
            icon={<LogoutIcon size={16} aria-hidden />}
          />
        </Menu.Dropdown>
      </Menu>
      {updateOpen && (
        <PluginUpdateDialog
          onClose={() => {
            setUpdateOpen(false)
            button.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </>
  )
}

function SheetHandle() {
  const drag = useRef<Drag | null>(null)
  const dragged = useRef(false)

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    const sheet = event.currentTarget.parentElement
    if (!event.isPrimary || event.button !== 0 || !sheet) {
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      sheet,
      pointerId: event.pointerId,
      startY: event.clientY,
      dy: 0,
      lastY: event.clientY,
      lastTime: event.timeStamp,
      speed: 0,
    }
    dragged.current = false
  }

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const current = drag.current
    if (!current || event.pointerId !== current.pointerId) {
      return
    }
    const elapsed = event.timeStamp - current.lastTime
    if (elapsed > 0) {
      current.speed = (event.clientY - current.lastY) / elapsed
    }
    current.lastY = event.clientY
    current.lastTime = event.timeStamp
    // Down only: the sheet is already as tall as it gets.
    current.dy = Math.max(0, event.clientY - current.startY)
    if (current.dy > DRAG_SLOP_PX) {
      dragged.current = true
    }
    current.sheet.style.transition = 'none'
    current.sheet.style.transform = `translateY(${current.dy}px)`
  }

  const onPointerUp = () => {
    const current = drag.current
    drag.current = null
    if (!current) {
      return
    }
    const close =
      current.dy > current.sheet.offsetHeight * CLOSE_SHARE ||
      (current.dy > FLICK_MIN_PX && current.speed > FLICK_SPEED)
    settle(current.sheet, close, closeSheet)
  }

  const onPointerCancel = () => {
    const current = drag.current
    drag.current = null
    if (current) {
      settle(current.sheet, false, closeSheet)
    }
  }

  return (
    <button
      type='button'
      className={classes.handle}
      aria-label='Hide info'
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      // The sheet closed or the capture was taken mid-drag (Esc, rotation).
      onLostPointerCapture={onPointerCancel}
      onClick={() => {
        // A drag's release also clicks: the drag already decided.
        if (dragged.current) {
          dragged.current = false
          return
        }
        closeSheet()
      }}
    >
      <span className={classes.grip} aria-hidden />
    </button>
  )
}

export const chrome = { Breadcrumb, MoreMenu, SheetHandle }
export type Chrome = typeof chrome
