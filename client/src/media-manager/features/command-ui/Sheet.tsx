// The `?` sheet (system.md §4, screens.md S16): every shortcut, built from the
// live keymap each time it opens, so any feature's keys appear without changes
// here. A modal dialog: Mantine traps focus and closes it on Esc, `?` closes
// it too, and focus goes back to where it was. The keymap pauses while it is
// open (aria-modal). Lazy chunk.

import { Modal } from '@mantine/core'
import { Fragment, useEffect, useRef, useState } from 'react'
import { runCommand } from '../../core/commands/registry'
import {
  isMacPlatform,
  listBindings,
  sheetBindings,
} from '../../core/keymap/bindings'
import { coreStore, useCore } from '../../core/state'
import { InfoIcon, KeyboardIcon } from '../../core/ui/icons'
import { focusedElement, isPaletteKey, returnFocusLater } from './dialog'
import { Kbd, Keys } from './Kbd'
import { chordParts } from './keys'
import classes from './Sheet.module.css'
import { buildSheet, mouseRows, type SheetGroup } from './sheetModel'

function readSheet(): {
  groups: SheetGroup[]
  filebird: boolean
} {
  const filebird = Boolean(
    coreStore.getState().bootstrap?.site?.filebird?.active,
  )
  return {
    filebird,
    groups: buildSheet({
      visible: sheetBindings({ filebird }),
      all: listBindings(),
      filebird,
    }),
  }
}

export function Sheet({ close }: { close: () => void }) {
  // Read once, before the Modal's focus trap moves focus.
  const [opener] = useState(focusedElement)
  const [{ groups, filebird }] = useState(readSheet)
  const mac = isMacPlatform()
  const phone = useCore((state) => state.viewport === 'phone')

  const dismiss = (then?: () => void) => {
    close()
    returnFocusLater(opener, then)
  }
  const dismissRef = useRef(dismiss)
  dismissRef.current = dismiss

  // `?` closes it too, and Mod+K swaps it for the palette. (Mantine drops
  // Modal.Content's onKeyDown; the keymap pauses inside modals.)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return
      }
      if (event.key === '?') {
        event.preventDefault()
        dismissRef.current()
      } else if (isPaletteKey(event)) {
        event.preventDefault()
        dismissRef.current(() => runCommand('palette.open'))
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <Modal.Root
      opened
      onClose={() => dismiss()}
      size={880}
      fullScreen={phone}
      yOffset={24}
      returnFocus={false}
      // Not Modal.Content's className: Mantine puts that on the fixed inner
      // wrapper too.
      classNames={{ content: classes.content }}
      centered
    >
      <Modal.Overlay />
      <Modal.Content data-mm-sheet=''>
        <Modal.Header className={classes.header}>
          <Modal.Title className={classes.title}>
            <KeyboardIcon size={18} stroke={1.75} aria-hidden />
            Keyboard shortcuts
          </Modal.Title>
          <Modal.CloseButton aria-label='Close' data-autofocus />
        </Modal.Header>
        <section
          className={classes.body}
          data-mm-sheet-body=''
          aria-label='Shortcuts'
          // A scroller: keyboard users scroll it once it has focus (axe).
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must take focus to scroll by keyboard
          tabIndex={0}
        >
          <div className={classes.columns} data-mm-sheet-columns=''>
            {groups.map((group) => (
              <div key={group.name} className={classes.group}>
                <h3 className={classes.groupTitle}>{group.name}</h3>
                <dl className={classes.list}>
                  {group.rows.map((row) => (
                    <div
                      key={`${row.label}${row.detail}`}
                      className={classes.row}
                    >
                      <dt className={classes.label}>
                        {row.label}
                        {row.detail && (
                          <span className={classes.mode}> (detail)</span>
                        )}
                      </dt>
                      <dd className={classes.keys}>
                        {row.chords.map((binding, index) => (
                          <Fragment
                            key={`${binding.key}${binding.mod}${binding.shift}`}
                          >
                            {index > 0 && (
                              <span className={classes.or}>or</span>
                            )}
                            <Keys parts={chordParts(binding, mac)} />
                          </Fragment>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
            <div className={classes.group}>
              <h3 className={classes.groupTitle}>Mouse</h3>
              <dl className={classes.list}>
                {mouseRows(mac, filebird).map((row) => (
                  <div key={row.label} className={classes.row}>
                    <dt className={classes.label}>{row.label}</dt>
                    <dd className={classes.gesture}>{row.gesture}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>
        <p className={classes.foot}>
          <InfoIcon size={14} stroke={1.75} aria-hidden />
          <span>
            Shortcuts follow the character you type, so they work on US and
            Danish keyboards, and none needs AltGr. Single keys pause while you
            type in a field; <Kbd>Esc</Kbd> leaves the field.
          </span>
        </p>
      </Modal.Content>
    </Modal.Root>
  )
}
