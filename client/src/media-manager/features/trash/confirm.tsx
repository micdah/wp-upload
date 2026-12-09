// The two Delete confirms, through core's confirm().
//
// Move to Trash (D93): small and undoable, so focus starts on its button.
//
// Delete permanently (system.md §2): a rich body. Thumbnails of up to five items, why it can't be undone, and where
// the items are used: the places add up from the items' `usageCount` (the
// first `usage?ids=` answer wins for its items), the listed posts come from
// that `usage` answer for the first 100 items. 25 or more items need the
// count typed.

import { LIMITS } from '../../../../../shared/library-api'
import { pictureFor } from '../../core/collection/renditions'
import { useUsage } from '../../core/data/inspector'
import { chunkIds, useItemChunks } from '../../core/data/items'
import { plural } from '../../core/ui/announce'
import { confirm } from '../../core/ui/confirm'
import { AlertIcon, FileIcon, InfoIcon } from '../../core/ui/icons'
import classes from './Delete.module.css'
import {
  quoted,
  summariseUsage,
  TYPE_TO_CONFIRM_FROM,
  type UsageInput,
} from './model'

/** Full items hydrated for counts and thumbnails (BatchPanel's limit). */
const HYDRATE_LIMIT = 1000
const THUMBS = 5
const TITLE_MAX = 40

export interface PermanentDeleteOptions {
  /** the items (all of them, or the Trash view's for Empty trash) */
  ids: readonly number[]
  /** how many items go (Empty trash: the whole Trash, ids or not) */
  count?: number
  /** the single item's title */
  title: string | null
  /** from the Trash: "removed from the server" wording */
  fromTrash: boolean
  /** Empty trash */
  emptying?: boolean
  /** D33: of `ids`, hidden by the filters */
  hidden: number
  /** an Author's foreign items, left out */
  skipped: number
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  const head = Math.ceil((max - 1) / 2)
  return `${text.slice(0, head)}…${text.slice(text.length - (max - 1 - head))}`
}

export function confirmTitle(options: PermanentDeleteOptions): string {
  const count = options.count ?? options.ids.length
  if (options.emptying) {
    return count === 1
      ? 'Delete the 1 item in the Trash permanently?'
      : `Delete all ${count.toLocaleString('en')} items in the Trash permanently?`
  }
  return count === 1 && options.title
    ? `Delete ${quoted(truncate(options.title, TITLE_MAX))} permanently?`
    : `Delete ${plural(count, 'item')} permanently?`
}

export interface MoveToTrashOptions {
  count: number
  /** the single item's title */
  title: string | null
  /** days until the Trash purges (`EMPTY_TRASH_DAYS`); 0: never */
  days: number
  /** D33: hidden by the filters */
  hidden: number
  /** D9: an Author's foreign items, left out */
  skipped: number
}

export function trashConfirmTitle(count: number, title: string | null) {
  return count === 1 && title
    ? `Move ${quoted(truncate(title, TITLE_MAX))} to Trash?`
    : `Move ${count.toLocaleString('en')} items to Trash?`
}

/** Asks before Move to Trash; resolves true when the user confirmed. */
export function confirmMoveToTrash(
  options: MoveToTrashOptions,
): Promise<boolean> {
  const { count, days, hidden, skipped } = options
  const them = count === 1 ? 'it' : 'them'
  return confirm({
    title: trashConfirmTitle(count, options.title),
    body: (
      <div className={classes.body} data-testid='trash-confirm'>
        <p className={classes.text}>
          {days > 0
            ? `You can restore ${them} from the Trash for ${plural(days, 'day')}.`
            : `You can restore ${them} from the Trash.`}
        </p>
        <HiddenAndSkipped hidden={hidden} skipped={skipped} />
      </div>
    ),
    confirmLabel: 'Move to Trash',
  })
}

/** D33's and D9's lines, shared by both confirms. */
function HiddenAndSkipped({
  hidden,
  skipped,
}: {
  hidden: number
  skipped: number
}) {
  return (
    <>
      {hidden > 0 && (
        <p className={classes.text}>
          {hidden === 1
            ? '1 of them is hidden by the current filters.'
            : `${hidden.toLocaleString('en')} of them are hidden by the current filters.`}
        </p>
      )}
      {skipped > 0 && (
        <p className={classes.text}>
          {plural(skipped, 'item')} uploaded by others{' '}
          {skipped === 1 ? 'stays' : 'stay'}: you can only delete your own
          media.
        </p>
      )}
    </>
  )
}

/** Asks; resolves true when the user confirmed. */
export function confirmPermanentDelete(
  options: PermanentDeleteOptions,
): Promise<boolean> {
  const count = options.count ?? options.ids.length
  const typed = count >= TYPE_TO_CONFIRM_FROM
  return confirm({
    title: confirmTitle(options),
    body: <DeleteConfirmBody {...options} count={count} />,
    confirmLabel: 'Delete permanently',
    tone: 'danger',
    typeToConfirm: typed ? String(count) : undefined,
    typeToConfirmLabel: typed ? (
      <>
        Type <strong>{count}</strong> to delete {count === 1 ? 'it' : 'them'}
      </>
    ) : undefined,
  })
}

function DeleteConfirmBody(props: PermanentDeleteOptions & { count: number }) {
  const { ids, count, fromTrash, hidden, skipped } = props
  const listed = ids.slice(0, LIMITS.usageIds)
  const usage = useUsage(listed)
  const hydrated = useItemChunks(chunkIds(ids.slice(0, HYDRATE_LIMIT)), 'full')
  const several = count > 1
  const inputs: UsageInput[] = ids.slice(0, HYDRATE_LIMIT).map((id) => {
    const entry = usage.items.get(id)
    const item = hydrated.items.get(id)
    return {
      id,
      filename: item?.filename ?? `#${id}`,
      refs: entry?.refs,
      count: entry ? entry.count : (item?.usageCount ?? null),
      unreadable: entry?.unreadable,
    }
  })
  const summary = summariseUsage(inputs)
  const loading = usage.pending || hydrated.pending
  // `usageCount` is null where the usage index doesn't cover an item yet.
  const indexing = !usage.complete || summary.unknown
  const checked = count > inputs.length ? inputs.length : null
  const pronoun = several ? 'They’re' : 'It’s'
  const why = fromTrash
    ? `${pronoun} removed from the server with all ${several ? 'their' : 'its'} sizes. This can’t be undone.`
    : 'This site has no media trash, so this can’t be undone. The files and all their sizes are removed from the server.'
  return (
    <div className={classes.body} data-testid='delete-confirm'>
      <Thumbs ids={ids} count={count} items={hydrated.items} />
      <p className={classes.text}>{why}</p>
      <HiddenAndSkipped hidden={hidden} skipped={skipped} />
      {ids.length === 0 ? null : loading ? (
        <p className={classes.notice} data-testid='usage-notice'>
          <InfoIcon size={16} aria-hidden className={classes.icon} />
          <span>Checking where {several ? 'they’re' : 'it’s'} used…</span>
        </p>
      ) : summary.places > 0 ? (
        <div
          className={classes.notice}
          data-tone='danger'
          data-testid='usage-notice'
        >
          <AlertIcon size={16} aria-hidden className={classes.icon} />
          <div>
            <strong>
              Used in {plural(summary.places, 'place')}
              {summary.lines.length === 0 && summary.unreadable > 0
                ? ' you can’t view'
                : ''}
              .
            </strong>{' '}
            These will show a broken image or link
            {summary.featured ? ', and lose their featured image' : ''}.
            {summary.lines.length > 0 && (
              <ul className={classes.usage}>
                {summary.lines.map((line) => (
                  <li key={line.key}>
                    <span className={classes.usageTitle}>{line.title}</span>
                    <span className={classes.usageMeta}>
                      {[
                        line.type.toLowerCase(),
                        line.featured ? 'featured image' : null,
                        line.file ? truncate(line.file, 28) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {summary.more > 0 && (
              <span className={classes.usageMeta}>
                and {summary.more.toLocaleString('en')} more
              </span>
            )}
            {summary.lines.length > 0 && summary.unreadable > 0 && (
              <span className={classes.usageMeta}>
                and {plural(summary.unreadable, 'place')} you can’t view
              </span>
            )}
            <UsageNotes indexing={indexing} checked={checked} />
          </div>
        </div>
      ) : (
        <div className={classes.notice} data-testid='usage-notice'>
          <InfoIcon size={16} aria-hidden className={classes.icon} />
          <div>
            Not used in any post or page we know of.
            <UsageNotes indexing={indexing} checked={checked} />
          </div>
        </div>
      )}
    </div>
  )
}

/** Why the where-used notice may not be the whole story. */
function UsageNotes({
  indexing,
  checked,
}: {
  indexing: boolean
  /** how many items were checked, when not all of them */
  checked: number | null
}) {
  return (
    <>
      {indexing && (
        <span className={classes.incomplete}>
          This may be incomplete: the usage index is still being built.
        </span>
      )}
      {checked !== null && (
        <span className={classes.incomplete}>
          Checked the first {checked.toLocaleString('en')} items.
        </span>
      )}
    </>
  )
}

function Thumbs({
  ids,
  count,
  items,
}: {
  ids: readonly number[]
  count: number
  items: ReadonlyMap<number, Parameters<typeof pictureFor>[0]>
}) {
  if (ids.length === 0) return null
  const shown = ids.slice(0, THUMBS)
  const more = count - shown.length
  const ratio = window.devicePixelRatio || 1
  return (
    <div className={classes.thumbs} aria-hidden>
      {shown.map((id) => {
        const item = items.get(id)
        const source = item ? pictureFor(item, 44, 44, ratio) : null
        return source ? (
          <img key={id} src={source} alt='' draggable={false} />
        ) : (
          <span key={id} className={classes.thumbFile}>
            <FileIcon size={16} />
          </span>
        )
      })}
      {more > 0 && (
        <span className={classes.thumbMore}>+{more.toLocaleString('en')}</span>
      )}
    </div>
  )
}
