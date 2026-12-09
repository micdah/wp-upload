// What the toolbar's update popover and the phone's update dialog show (D94):
// the banner's content, which can't be dismissed here. Part of the system
// feature's lazy `ui` chunk.

import { ActionIcon, Modal } from '@mantine/core'
import { useEffect, useId, useRef } from 'react'
import type { PluginStatus } from '../../../../../../shared/library-api'
import { useCore } from '../../../core/state'
import { CloseIcon } from '../../../core/ui/icons'
import { Changelog } from '../shared/Changelog'
import { NoBundledZip, PluginDownload } from '../shared/PluginDownload'
import { UpdateSteps, UpdateSummary } from '../shared/Update'
import classes from './Update.module.css'
import { UPDATE_LABEL } from './UpdateButton'

function UpdateBody({ plugin }: { plugin: PluginStatus }) {
  const changesId = useId()
  const changes = plugin.bundled?.changelog ?? []
  return (
    <div className={classes.body} data-mm-update-body=''>
      <UpdateSummary plugin={plugin} className={classes.text} />
      {plugin.bundled ? (
        <div>
          <PluginDownload bundled={plugin.bundled} size='xs' />
        </div>
      ) : (
        <NoBundledZip />
      )}
      <UpdateSteps className={classes.text} />
      {changes.length > 0 && (
        <section aria-labelledby={changesId}>
          <h3 id={changesId} className={classes.subhead}>
            What’s new
          </h3>
          <Changelog entries={changes} />
        </section>
      )}
    </div>
  )
}

/** The popover's content, below its title (`titleId` names the dialog). */
export function UpdatePanel({
  titleId,
  onClose,
}: {
  titleId: string
  onClose: () => void
}) {
  const plugin = useCore((state) => state.bootstrap?.plugin ?? null)
  const close = useRef<HTMLButtonElement>(null)
  // The popover's focus trap ran before this lazy part arrived.
  useEffect(() => {
    close.current?.focus({ preventScroll: true })
  }, [])
  if (plugin?.state !== 'update-available') {
    return null
  }
  return (
    <>
      <div className={classes.header} data-mm-no-select=''>
        <h2 id={titleId} className={classes.title}>
          {UPDATE_LABEL}
        </h2>
        <ActionIcon
          ref={close}
          variant='subtle'
          color='gray'
          size='md'
          aria-label='Close'
          onClick={onClose}
        >
          <CloseIcon size={16} aria-hidden />
        </ActionIcon>
      </div>
      <UpdateBody plugin={plugin} />
    </>
  )
}

/** The phone's version: a modal, opened from the More menu. */
export function UpdateDialog({ onClose }: { onClose: () => void }) {
  const plugin = useCore((state) => state.bootstrap?.plugin ?? null)
  return (
    <Modal
      opened={plugin?.state === 'update-available'}
      onClose={onClose}
      title={UPDATE_LABEL}
      closeButtonProps={{ 'aria-label': 'Close' }}
      // The More menu's button takes focus back (onClose).
      returnFocus={false}
      classNames={{
        content: classes.dialogContent,
        title: classes.title,
        body: classes.dialogBody,
      }}
      attributes={{ header: { 'data-mm-no-select': '' } }}
    >
      {plugin && <UpdateBody plugin={plugin} />}
    </Modal>
  )
}
