import { Button } from '@mantine/core'
import { useState } from 'react'
import type { PluginState } from '../../../../../../shared/library-api'
import { announce } from '../../../core/ui/announce'
import { RetryIcon } from '../../../core/ui/icons'
import { clockTime } from '../shared/time'
import classes from './Screens.module.css'

type CheckState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'checked'; at: Date }

/**
 * **Check again**: re-runs bootstrap. When the plugin state changed, Boot
 * swaps the screen; otherwise the line under the button says when it
 * checked and what it still found (`stillText`, e.g. "still not found").
 */
export function CheckAgain({
  pluginState,
  onCheck,
  stillText,
  primary = false,
}: {
  pluginState: PluginState
  onCheck: () => Promise<PluginState | null>
  stillText: string
  primary?: boolean
}) {
  const [state, setState] = useState<CheckState>({ phase: 'idle' })
  const checking = state.phase === 'checking'
  const run = async () => {
    if (checking) {
      return
    }
    setState({ phase: 'checking' })
    announce('Checking…')
    const now = await onCheck()
    if (now !== pluginState) {
      // Another screen (or the app) takes over.
      setState({ phase: 'idle' })
      return
    }
    const at = new Date()
    setState({ phase: 'checked', at })
    announce(statusText(at, stillText))
  }

  return (
    <div className={classes.check}>
      <Button
        type='button'
        variant={primary ? 'filled' : 'default'}
        leftSection={<RetryIcon size={16} aria-hidden />}
        // Not `disabled`: the button keeps focus while it checks.
        aria-disabled={checking || undefined}
        data-checking={checking || undefined}
        onClick={() => {
          void run()
        }}
      >
        {checking ? 'Checking…' : 'Check again'}
      </Button>
      <p className={classes.status} data-mm-check-status=''>
        {state.phase === 'checking' && 'Checking…'}
        {state.phase === 'checked' && statusText(state.at, stillText)}
      </p>
    </div>
  )
}

function statusText(at: Date, stillText: string): string {
  return `Checked at ${clockTime(at)} · ${stillText}`
}
