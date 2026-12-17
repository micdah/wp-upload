// The screens Boot shows when WordPress is unreachable or rejects the app
// password. Loaded lazily by Boot, so they stay out of the initial
// media-manager chunk and its size budget. The plugin's screens (onboarding, update,
// forbidden) are the system feature's (features/system/screens).

import { Button, Text } from '@mantine/core'
import { LockIcon, OfflineIcon, RetryIcon } from '../../core/ui/icons'
import { StateScreen } from './StateScreen'
import { RetryButton } from './screens'

/** `bootstrap.wp.state` is `unreachable`. */
export function WordPressUnreachableScreen({
  message,
  onRetry,
  retrying,
}: {
  message: string | null
  onRetry: () => void
  retrying: boolean
}) {
  return (
    <StateScreen
      icon={<OfflineIcon size={24} />}
      title='WordPress is unreachable'
      actions={
        <Button
          type='button'
          variant='default'
          leftSection={<RetryIcon size={16} />}
          onClick={onRetry}
          loading={retrying}
        >
          Try again
        </Button>
      }
    >
      <Text size='sm'>
        The server is running, but WordPress didn't answer it. Your media is
        safe; try again in a moment.
      </Text>
      {message && (
        <Text size='sm' c='dimmed'>
          {message}
        </Text>
      )}
    </StateScreen>
  )
}

/** `bootstrap.wp.state` is `auth_failed`: WordPress rejected the app password. */
export function AppPasswordRejectedScreen({
  message,
  onRetry,
}: {
  message: string | null
  onRetry: () => void
}) {
  return (
    <StateScreen
      icon={<LockIcon size={24} />}
      title='WordPress rejected the app password'
      actions={<RetryButton onRetry={onRetry} />}
    >
      <Text size='sm'>
        The server signs in to WordPress with an Application Password, and
        WordPress no longer accepts it. Ask whoever runs this app to create a
        new Application Password for its WordPress user and update the server's
        configuration.
      </Text>
      {message && (
        <Text size='sm' c='dimmed'>
          {message}
        </Text>
      )}
    </StateScreen>
  )
}
