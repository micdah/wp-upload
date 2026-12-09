// D94: while bootstrap says `update-available`, an icon next to the account
// menu that can't be dismissed. It opens a popover with the banner's content
// (UpdatePanel, in the lazy `ui` chunk); the phone has it in the More menu.

import { ActionIcon, Popover, Tooltip } from '@mantine/core'
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import { useKeyLayer } from '../../../core/keymap/layers'
import { useCore } from '../../../core/state'
import { UpdateIcon } from '../../../core/ui/icons'
import { loadUi } from '../load'

export { UpdateIcon }

export const UPDATE_LABEL = 'Plugin update available'

const UpdatePanel = lazy(() =>
  loadUi().then((module) => ({ default: module.UpdatePanel })),
)

/** True while the plugin has an update to offer. */
export function usePluginUpdate(): boolean {
  return useCore(
    (state) => state.bootstrap?.plugin?.state === 'update-available',
  )
}

export function UpdateButton({ className }: { className?: string }) {
  const [opened, setOpened] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  // Fetched now, so the panel is there for the first click's focus trap.
  useEffect(() => {
    void loadUi()
  }, [])
  const close = () => {
    setOpened(false)
    button.current?.focus({ preventScroll: true })
  }
  // Esc while focus is on the trigger; inside, the dropdown handles it.
  useKeyLayer('plugin-update', close, opened)
  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position='bottom-end'
      width={360}
      shadow='md'
      withinPortal
      trapFocus
      // Esc inside is the dropdown's own (below): Mantine's would also return
      // focus after an outside click.
      closeOnEscape={false}
    >
      {/* The tooltip outside the target, which sets the button's ARIA. */}
      <Tooltip label={UPDATE_LABEL} openDelay={400}>
        <Popover.Target>
          <ActionIcon
            ref={button}
            type='button'
            variant='subtle'
            color='gray'
            size='lg'
            className={className}
            aria-label={UPDATE_LABEL}
            onClick={() => setOpened((open) => !open)}
          >
            <UpdateIcon size={20} aria-hidden />
          </ActionIcon>
        </Popover.Target>
      </Tooltip>
      <Popover.Dropdown
        aria-labelledby={titleId}
        p={0}
        data-mm-update-popover=''
        // App shortcuts must not act on the grid underneath.
        data-mm-local-keys=''
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault()
            close()
          }
        }}
      >
        <Suspense fallback={null}>
          <UpdatePanel titleId={titleId} onClose={close} />
        </Suspense>
      </Popover.Dropdown>
    </Popover>
  )
}
