// The filter bar above the grid: the
// type filter as one segmented control, the Missing alt toggle, removable
// chips for the active extra filters, the "+ Filter" menu (size,
// orientation, months with media), Clear all, and the live summary
// `N items · total size`.
//
// Counts come from facets (`docs/server-api.md`, "GET `facets`"): the faceted
// `controls` for the controls (`folder` and `months` from an older plugin
// without them), the `view` scope for the summary. Which type segments show
// comes from the `folder` scope. Never stale counts, never spinners; see Bar
// for what shows while counts load. Every filter lives in the URL and is
// written with replace; changing filters keeps the selection.

import { Menu } from '@mantine/core'
import { type MouseEvent, useRef } from 'react'
import type { Facets } from '../../../../../shared/library-api'
import { useCollection } from '../../core/collection/hooks'
import { useFacets } from '../../core/data/facets'
import { AddIcon, AltIcon, CloseIcon } from '../../core/ui/icons'
import { noSelectProps } from '../../core/ui/noSelect'
import { useUploadingCount } from '../../core/uploads/pending'
import { hasActiveFilters } from '../../core/url/codec'
import type { UrlPatch } from '../../core/url/history'
import { urlStore, useUrlState } from '../../core/url/useUrlState'
import { Count } from './Count'
import { useClippedSides } from './clippedSides'
import classes from './Filters.module.css'
import { MenuChoice, MenuGroup } from './MenuChoice'
import {
  activeExtraChips,
  CLEAR_FILTERS,
  type ControlCounts,
  controlCounts,
  type ExtraFilter,
  monthChoices,
  monthLabel,
  ORIENTATION_OPTIONS,
  SIZE_OPTIONS,
  summaryText,
  typeChips,
} from './model'
import { TypeSegments } from './TypeSegments'

/** The facets of the current query, and whether they belong to it. */
function useCurrentFacets() {
  const collection = useCollection()
  const query = collection.query
  const result = useFacets(query, { keepPrevious: true })
  const data: Facets | undefined = result.data
  // The previous query's facets still hold this folder's `folder` scope
  // (it ignores the other filters); another folder's never do.
  const folder = data && data.query.folder === query.folder ? data : undefined
  const exact = data && !result.isPlaceholderData ? data : undefined
  return { collection, folder, exact }
}

/** The URL patch that removes one extra filter. */
const REMOVE: Record<ExtraFilter, UrlPatch> = {
  size: { size: null },
  orient: { orient: null },
  month: { month: null },
}

function ChipSkeletons() {
  return (
    <span className={classes.skeletons} aria-hidden>
      {[46, 72, 58, 88].map((width) => (
        <span key={width} className={classes.skeleton} style={{ width }} />
      ))}
    </span>
  )
}

function AddFilterMenu({
  counts,
  loading,
  ready,
}: {
  counts: ControlCounts | null
  /** `counts` are the previous query's: counts show as skeletons */
  loading: boolean
  /** this folder's facets are in */
  ready: boolean
}) {
  const size = useUrlState((state) => state.size)
  const orient = useUrlState((state) => state.orient)
  const month = useUrlState((state) => state.month)
  // The previous query's months may not be this query's: the selected one
  // only, until the exact ones arrive.
  const months = monthChoices(
    ready && !loading ? (counts?.months ?? []) : null,
    month,
  )
  // Choosing the active value again turns that filter off.
  return (
    // No initial-focus placeholder: a menu may only own items, groups and
    // separators (axe's aria-required-children).
    <Menu
      position='bottom-start'
      withinPortal
      withInitialFocusPlaceholder={false}
    >
      <Menu.Target>
        <button type='button' className={classes.chip} data-mm-add-filter=''>
          <AddIcon size={14} aria-hidden />
          Filter
        </button>
      </Menu.Target>
      <Menu.Dropdown className={classes.menu}>
        <MenuGroup label='Size'>
          {SIZE_OPTIONS.map(({ key, label }) => (
            <MenuChoice
              key={key}
              checked={size === key}
              label={label}
              count={counts?.sizes?.[key]}
              loading={loading}
              patch={{ size: size === key ? null : key }}
            />
          ))}
        </MenuGroup>
        <Menu.Divider />
        <MenuGroup label='Orientation'>
          {ORIENTATION_OPTIONS.map(({ key, label }) => (
            <MenuChoice
              key={key}
              checked={orient === key}
              label={label}
              count={counts?.orients?.[key]}
              loading={loading}
              patch={{ orient: orient === key ? null : key }}
            />
          ))}
        </MenuGroup>
        <Menu.Divider />
        <MenuGroup label='Uploaded'>
          {months.map((entry) => (
            <MenuChoice
              key={entry.month}
              checked={month === entry.month}
              label={monthLabel(entry.month)}
              count={entry.count}
              patch={{ month: month === entry.month ? null : entry.month }}
            />
          ))}
          {(!ready || loading) && (
            <Menu.Item disabled>Loading months…</Menu.Item>
          )}
          {ready && !loading && months.length === 0 && (
            <Menu.Item disabled>No months with media</Menu.Item>
          )}
        </MenuGroup>
      </Menu.Dropdown>
    </Menu>
  )
}

export function FilterBar() {
  const inTrash = useUrlState((state) => state.folder === 'trash')
  if (inTrash) {
    // The Trash ignores every filter; the trash feature owns its bar.
    return null
  }
  return <Bar />
}

function Bar() {
  const type = useUrlState((state) => state.type)
  const alt = useUrlState((state) => state.alt)
  const size = useUrlState((state) => state.size)
  const orient = useUrlState((state) => state.orient)
  const month = useUrlState((state) => state.month)
  const filtered = useUrlState(hasActiveFilters)
  const barRef = useRef<HTMLDivElement>(null)
  const chipsRef = useRef<HTMLDivElement>(null)
  useClippedSides(chipsRef)
  const { collection, folder, exact } = useCurrentFacets()
  const uploading = useUploadingCount(collection.query)
  // Loading: `controls` depend on every filter, so the previous query's are
  // stale. The chips stay (which types show comes from the folder scope,
  // still right) with skeletons as wide as the old counts until this
  // query's facets arrive. Without `controls` (an older plugin) the counts
  // are the folder scope, so the previous query's still hold. Another
  // folder: chip skeletons.
  const loading = !exact && folder?.controls !== undefined
  const source = exact ?? folder
  const counts = source ? controlCounts(source) : null
  const extras = activeExtraChips({ size, orient, month })
  const settled = collection.status === 'success' && !collection.isPlaceholder

  const clearAll = (event: MouseEvent<HTMLButtonElement>) => {
    // The button goes away: keep keyboard focus in the bar.
    if (document.activeElement === event.currentTarget) {
      barRef.current
        ?.querySelector<HTMLElement>('[role="radio"], [data-mm-add-filter]')
        ?.focus()
    }
    urlStore().navigate(CLEAR_FILTERS)
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of filter toggles, not a fieldset
    <div
      ref={barRef}
      className={classes.bar}
      role='group'
      aria-label='Filters'
      {...noSelectProps}
    >
      <div ref={chipsRef} className={classes.chips}>
        {folder ? (
          <>
            <TypeSegments
              chips={typeChips(folder.folder, counts, type)}
              loading={loading}
            />
            <button
              type='button'
              className={classes.chip}
              aria-pressed={alt === 'missing'}
              onClick={() =>
                urlStore().navigate({
                  alt: alt === 'missing' ? null : 'missing',
                })
              }
            >
              <AltIcon size={14} aria-hidden />
              Missing alt
              <Count
                value={counts?.missingAlt ?? null}
                loading={loading}
                compact
              />
            </button>
          </>
        ) : (
          <ChipSkeletons />
        )}
        {extras.map((chip) => (
          <button
            key={chip.filter}
            type='button'
            className={classes.chip}
            data-active=''
            aria-label={`Remove filter: ${chip.label}`}
            title='Remove filter'
            onClick={() => urlStore().navigate(REMOVE[chip.filter])}
          >
            {chip.label}
            <CloseIcon size={14} aria-hidden className={classes.remove} />
          </button>
        ))}
      </div>
      <AddFilterMenu
        counts={counts}
        loading={loading}
        ready={folder !== undefined}
      />
      {filtered && (
        <button
          type='button'
          className={classes.chip}
          aria-label='Clear all filters'
          title='Clear search and filters'
          onClick={clearAll}
        >
          <CloseIcon size={14} aria-hidden />
          Clear all
        </button>
      )}
      <span className={classes.summary} data-mm-summary=''>
        {settled
          ? summaryText(
              collection.total,
              exact ? exact.view.bytes : null,
              uploading,
            )
          : ' '}
      </span>
    </div>
  )
}
