// Opening a media item from the palette: the user chose that item, so the
// folder and the filters that would hide it are cleared first. That is an
// explicit choice, unlike a deep link to a hidden item ("Not in this view"),
// where filters are never changed behind the user's back.

import {
  IMAGE_LIKE_KINDS,
  ORIENTATION_RATIO,
  type Orientation,
  SIZE_FILTER_BYTES,
  TYPE_FILTER_KINDS,
} from '../../../../../shared/constants'
import type { LibraryItemTile } from '../../../../../shared/schemas'
import type { UrlState } from '../../core/url/codec'
import type { UrlPatch } from '../../core/url/history'

export type RevealItem = Pick<
  LibraryItemTile,
  'kind' | 'alt' | 'filesize' | 'width' | 'height' | 'uploadedAt' | 'folder'
>

function orientationOf(item: RevealItem): Orientation | null {
  if (item.width <= 0 || item.height <= 0) {
    return null
  }
  const ratio = item.width / item.height
  if (ratio > ORIENTATION_RATIO.landscapeAbove) {
    return 'landscape'
  }
  return ratio < ORIENTATION_RATIO.portraitBelow ? 'portrait' : 'square'
}

/**
 * The URL patch that shows `item` in the grid. `visible`: the current view
 * already has it (nothing to clear). The search text is cleared whenever the
 * item is hidden (the server decides what it matches, and the palette's own
 * search found it); a filter only when the item fails it; the folder when
 * the item isn't in it. If none of that explains why it is hidden, every
 * filter goes, unless the view is still loading (`settled` false: the item
 * may well be in it).
 */
export function revealPatch(
  item: RevealItem,
  url: Pick<
    UrlState,
    'folder' | 'q' | 'type' | 'alt' | 'size' | 'orient' | 'month'
  >,
  visible: boolean,
  settled = true,
): UrlPatch {
  if (visible) {
    return {}
  }
  const patch: UrlPatch = {}
  if (
    url.folder === 'trash' ||
    (url.folder !== 'all' && url.folder !== item.folder)
  ) {
    patch.folder = 'all'
  }
  if (url.q !== null) {
    patch.q = null
  }
  if (
    url.type !== null &&
    !(TYPE_FILTER_KINDS[url.type] as readonly string[]).includes(item.kind)
  ) {
    patch.type = null
  }
  if (
    url.alt === 'missing' &&
    !(
      (IMAGE_LIKE_KINDS as readonly string[]).includes(item.kind) &&
      item.alt.trim() === ''
    )
  ) {
    patch.alt = null
  }
  if (
    url.size !== null &&
    !((item.filesize ?? 0) > SIZE_FILTER_BYTES[url.size])
  ) {
    patch.size = null
  }
  if (url.orient !== null && orientationOf(item) !== url.orient) {
    patch.orient = null
  }
  // `month` is in the site's time zone and `uploadedAt` in UTC, so near a
  // month's end a match can't be told here: opening was an explicit choice.
  if (url.month !== null) {
    patch.month = null
  }
  if (Object.keys(patch).length === 0) {
    if (!settled) {
      return {}
    }
    return {
      folder: 'all',
      q: null,
      type: null,
      alt: null,
      size: null,
      orient: null,
      month: null,
    }
  }
  return patch
}
