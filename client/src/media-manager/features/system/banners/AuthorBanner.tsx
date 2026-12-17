import { LockIcon } from '../../../core/ui/icons'
import { Banner } from './Banner'
import classes from './Banners.module.css'

/**
 * The Author banner: the user can't edit others' media. Dismissed for the
 * browser session.
 */
export function AuthorBanner({ onDismiss }: { onDismiss: () => void }) {
  return (
    <Banner
      kind='author'
      tone='neutral'
      label='Your access'
      icon={<LockIcon size={18} />}
      onDismiss={onDismiss}
      dismissLabel='Dismiss for this session'
    >
      <p className={classes.text}>
        You’re signed in as an <strong>Author</strong>. You can upload, and edit
        or delete media you uploaded. Other media is read-only — ask an Editor
        for more access.
      </p>
    </Banner>
  )
}
