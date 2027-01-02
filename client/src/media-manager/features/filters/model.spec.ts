import { describe, expect, it } from 'vitest'
import { SORT_KEYS } from '../../../../../shared/constants'
import type { Facets } from '../../../../../shared/schemas'
import {
  activeExtraChips,
  CLEAR_FILTERS,
  compactCount,
  controlCounts,
  formatBytes,
  monthChoices,
  monthLabel,
  SORT_LABELS,
  summaryText,
  typeChips,
} from './model'

const FOLDER = {
  total: 18,
  bytes: 126_891_208,
  types: { image: 13, video: 2, audio: 0, document: 3 },
  missingAlt: 4,
  unused: 10,
  editable: 18,
}

const FACETS: Facets = {
  rev: '1',
  query: {
    folder: 'all',
    q: null,
    type: null,
    alt: 'missing',
    size: null,
    orient: null,
    month: null,
    sort: 'date-desc',
  },
  view: { ...FOLDER, total: 4 },
  folder: FOLDER,
  months: [
    { month: '2026-11', count: 10 },
    { month: '2024-12', count: 8 },
  ],
  indexComplete: true,
  usageComplete: true,
}

const CONTROLS = {
  types: { image: 4, video: 0, audio: 0, document: 0 },
  missingAlt: 4,
  months: [{ month: '2026-11', count: 4 }],
  sizes: { gt1: 3, gt5: 1 },
  orients: { landscape: 2, portrait: 1, square: 0 },
}

describe('controlCounts', () => {
  it('reads the faceted controls, with All as the sum of the types', () => {
    expect(controlCounts({ ...FACETS, controls: CONTROLS })).toEqual({
      faceted: true,
      all: 4,
      types: CONTROLS.types,
      missingAlt: 4,
      months: CONTROLS.months,
      sizes: CONTROLS.sizes,
      orients: CONTROLS.orients,
    })
  })

  it('falls back to the folder and its months without controls', () => {
    expect(controlCounts(FACETS)).toEqual({
      faceted: false,
      all: 18,
      types: FOLDER.types,
      missingAlt: 4,
      months: FACETS.months,
      sizes: null,
      orients: null,
    })
  })
})

describe('typeChips', () => {
  it('shows All plus every type with items in the folder, with the folder counts', () => {
    expect(typeChips(FOLDER, controlCounts(FACETS), null)).toEqual([
      { type: null, label: 'All', count: 18, active: true },
      { type: 'image', label: 'Images', count: 13, active: false },
      { type: 'video', label: 'Video', count: 2, active: false },
      { type: 'document', label: 'Documents', count: 3, active: false },
    ])
  })

  it('keeps the folder’s types at a faceted 0, so they don’t come and go', () => {
    const counts = controlCounts({ ...FACETS, controls: CONTROLS })
    expect(typeChips(FOLDER, counts, null)).toEqual([
      { type: null, label: 'All', count: 4, active: true },
      { type: 'image', label: 'Images', count: 4, active: false },
      { type: 'video', label: 'Video', count: 0, active: false },
      { type: 'document', label: 'Documents', count: 0, active: false },
    ])
  })

  it('keeps an active type with no items, so it can be turned off', () => {
    const chips = typeChips(FOLDER, controlCounts(FACETS), 'audio')
    expect(chips.map((chip) => chip.type)).toEqual([
      null,
      'image',
      'video',
      'audio',
      'document',
    ])
    expect(chips.find((chip) => chip.active)).toMatchObject({
      type: 'audio',
      count: 0,
    })
  })

  it('has no counts while they load', () => {
    expect(
      typeChips(FOLDER, null, null).every((chip) => chip.count === null),
    ).toBe(true)
  })
})

describe('monthChoices', () => {
  it('lists the months with items, newest first', () => {
    expect(monthChoices(FACETS.months, null)).toEqual(FACETS.months)
    expect(monthChoices([], null)).toEqual([])
  })

  it('keeps the selected month at 0, in date order', () => {
    expect(monthChoices(FACETS.months, '2025-03')).toEqual([
      { month: '2026-11', count: 10 },
      { month: '2025-03', count: 0 },
      { month: '2024-12', count: 8 },
    ])
    expect(monthChoices(FACETS.months, '2024-12')).toEqual(FACETS.months)
  })

  it('shows only the selected month, count unknown, while months load', () => {
    expect(monthChoices(null, '2025-03')).toEqual([
      { month: '2025-03', count: null },
    ])
    expect(monthChoices(null, null)).toEqual([])
  })
})

describe('activeExtraChips', () => {
  it('lists the active size, orientation and month filters in order', () => {
    expect(activeExtraChips({ size: null, orient: null, month: null })).toEqual(
      [],
    )
    expect(
      activeExtraChips({ size: 'gt5', orient: 'portrait', month: '2026-11' }),
    ).toEqual([
      { filter: 'size', label: '> 5 MB' },
      { filter: 'orient', label: 'Portrait' },
      { filter: 'month', label: 'November 2026' },
    ])
  })
})

describe('CLEAR_FILTERS', () => {
  it('clears search and every filter, but not the folder or sort', () => {
    expect(CLEAR_FILTERS).toEqual({
      q: null,
      type: null,
      alt: null,
      size: null,
      orient: null,
      month: null,
    })
  })
})

describe('labels and formats', () => {
  it('labels every sort key', () => {
    for (const key of SORT_KEYS) {
      expect(SORT_LABELS[key]).toBeTruthy()
    }
  })

  it('names months in English whatever the time zone', () => {
    expect(monthLabel('2024-01')).toBe('January 2024')
    expect(monthLabel('2026-12')).toBe('December 2026')
    expect(monthLabel('nonsense')).toBe('nonsense')
  })

  it('formats sizes in decimal units', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(999)).toBe('999 B')
    expect(formatBytes(1000)).toBe('1.0 kB')
    expect(formatBytes(126_891_208)).toBe('127 MB')
    expect(formatBytes(12_345_678)).toBe('12.3 MB')
    expect(formatBytes(4_200_000_000)).toBe('4.2 GB')
  })

  it('writes the summary, with the size once it is known', () => {
    expect(summaryText(1, null)).toBe('1 item')
    expect(summaryText(50_000, 4_200_000_000)).toBe('50,000 items · 4.2 GB')
  })

  it('adds the uploads still going in the view', () => {
    expect(summaryText(93, null, 3)).toBe('93 items · 3 uploading')
    expect(summaryText(93, 220_000_000_000, 1)).toBe(
      '93 items · 220 GB · 1 uploading',
    )
    expect(summaryText(93, null, 0)).toBe('93 items')
  })

  it('shortens chip counts from 10,000 up, with one decimal and no trailing .0', () => {
    expect(compactCount(0)).toBe('0')
    expect(compactCount(9_999)).toBe('9,999')
    expect(compactCount(10_000)).toBe('10k')
    expect(compactCount(48_213)).toBe('48.2k')
    expect(compactCount(48_049)).toBe('48k')
    expect(compactCount(999_949)).toBe('999.9k')
    expect(compactCount(999_950)).toBe('1M')
    expect(compactCount(1_250_000)).toBe('1.3M')
  })
})
