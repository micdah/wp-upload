import { describe, expect, it, vi } from 'vitest'
import type { Folder } from '../../../../../shared/library-api'
import {
  AVAILABLE,
  type Availability,
  commandInfo,
  NOT_IMPLEMENTED,
} from '../../core/commands/registry'
import type { RegisteredBinding } from '../../core/keymap/bindings'
import { DEFAULT_BINDINGS } from '../../core/keymap/defaultBindings'
import { DEFAULT_URL_STATE, type UrlState } from '../../core/url/codec'
import { reportTiming, timingLimit } from '../../test/timingBudgets'
import {
  type ActionEnv,
  commandActions,
  folderEntries,
  mediaEntries,
  type PaletteEntry,
  paletteResults,
  suggestedActions,
  urlActions,
} from './sources'

const BINDINGS: RegisteredBinding[] = DEFAULT_BINDINGS.map((binding) => ({
  ...binding,
  feature: 'core',
}))

function env(
  overrides: Partial<ActionEnv> = {},
): ActionEnv & { ran: unknown[] } {
  const ran: unknown[] = []
  return {
    ran,
    commands: [
      'grid.move-focus',
      'detail.step',
      'grid.density-step',
      'panels.toggle-folders',
      'items.delete',
      'items.download',
      'palette.open',
      'folders.context-menu',
      'help.shortcuts',
      'upload.pick',
    ],
    isImplemented: (name) => name !== 'upload.pick',
    availability: () => AVAILABLE,
    info: commandInfo,
    bindings: BINDINGS,
    detail: false,
    targets: 0,
    url: DEFAULT_URL_STATE,
    run: (name, args) => {
      ran.push(args === undefined ? name : [name, args])
    },
    navigate: () => {},
    ...overrides,
  }
}

function labels(entries: readonly PaletteEntry[]): string[] {
  return entries.map((entry) => entry.label)
}

describe('commandActions', () => {
  it('lists implemented, available commands with their labels and chords', () => {
    const actions = commandActions(env())
    expect(labels(actions)).toEqual([
      'Larger thumbnails',
      'Smaller thumbnails',
      'Toggle folder column',
      'Keyboard shortcuts',
    ])
    expect(
      actions.find((entry) => entry.label === 'Toggle folder column')?.chord
        ?.key,
    ).toBe('f')
  })

  it('runs commands that need arguments with their bindings’ arguments', () => {
    const context = env()
    const larger = commandActions(context).find(
      (entry) => entry.label === 'Larger thumbnails',
    )
    larger?.run()
    expect(context.ran).toEqual([['grid.density-step', { direction: 1 }]])
    expect(larger?.chord?.key).toBe('+')
  })

  it('leaves out unavailable commands and those whose available() needs arguments', () => {
    const actions = commandActions(
      env({
        availability: (name, args) => {
          if (name === 'panels.toggle-folders') {
            return { ok: false, code: 'x', reason: 'No' } satisfies Availability
          }
          if (
            name === 'grid.density-step' &&
            (args as { direction: number }).direction === -1
          ) {
            throw new Error('boom')
          }
          return AVAILABLE
        },
      }),
    )
    expect(labels(actions)).toEqual(['Larger thumbnails', 'Keyboard shortcuts'])
  })

  it('offers Download and Delete only with a target, with the count as hint', () => {
    const actions = commandActions(env({ targets: 3 }))
    const deletes = actions.filter(
      (entry) =>
        entry.icon.kind === 'command' && entry.icon.name === 'items.delete',
    )
    expect(labels(deletes)).toEqual(['Move to Trash', 'Delete permanently…'])
    expect(deletes[0]?.hint).toBe('3 items')
    expect(deletes[0]?.chord?.key).toBe('Delete')
    expect(deletes[1]?.chord).toMatchObject({ key: 'Delete', shift: true })
    expect(labels(actions)).toContain('Download')
  })

  it('leaves out Move to Trash where it is refused, keeping Delete permanently…', () => {
    const context = env({
      targets: 1,
      availability: (name, args) =>
        name === 'items.delete' &&
        !(args as { permanent?: boolean } | undefined)?.permanent
          ? { ok: false, code: 'refused', reason: 'Trash is off' }
          : AVAILABLE,
    })
    const deletes = commandActions(context).filter(
      (entry) =>
        entry.icon.kind === 'command' && entry.icon.name === 'items.delete',
    )
    expect(labels(deletes)).toEqual(['Delete permanently…'])
    deletes[0]?.run()
    expect(context.ran).toEqual([['items.delete', { permanent: true }]])
  })

  it('shows the chord that works in the current mode', () => {
    const context = env({
      commands: ['detail.close'],
      isImplemented: () => true,
    })
    expect(commandActions({ ...context, detail: true })[0]?.chord?.key).toBe(
      'Escape',
    )
  })

  it('never lists the palette itself or the folder menu', () => {
    const names = commandActions(env()).map((entry) => entry.key)
    expect(names).not.toContain('command:palette.open')
    expect(names).not.toContain('command:folders.context-menu')
  })

  it('names the change Undo would revert, its toast long gone or not', () => {
    const undo = (undoLabel: string | null) =>
      commandActions(env({ commands: ['undo.last'], undoLabel }))[0]
    expect(undo('Moved 2 items to “Press kit”')?.label).toBe(
      'Undo: Moved 2 items to “Press kit”',
    )
    expect(undo(null)?.label).toBe('Undo the last change')
    expect(undo(null)?.chord).toMatchObject({ key: 'z', mod: true })
  })

  it('skips commands nobody implements', () => {
    expect(labels(commandActions(env()))).not.toContain('Upload files')
    expect(NOT_IMPLEMENTED.ok).toBe(false)
  })
})

describe('urlActions', () => {
  const navigate = vi.fn()

  function url(patch: Partial<UrlState> = {}): UrlState {
    return { ...DEFAULT_URL_STATE, ...patch }
  }

  it('offers the type and missing-alt filters and the other sort orders', () => {
    const actions = urlActions(url(), navigate)
    expect(labels(actions)).toEqual([
      'Filter: Images',
      'Filter: Video',
      'Filter: Audio',
      'Filter: Documents',
      'Filter: Missing alt text',
      'Sort: Oldest',
      'Sort: Title A–Z',
      'Sort: File name A–Z',
      'Sort: Largest file',
      'Sort: Smallest file',
      'Sort: Largest dimensions',
      'Sort: File type',
    ])
  })

  it('offers Clear filters and the inverse filters while filtered', () => {
    const actions = urlActions(
      url({ type: 'video', alt: 'missing', q: 'x' }),
      navigate,
    )
    expect(labels(actions)).toContain('Clear filters')
    expect(labels(actions)).toContain('Filter: All types')
    expect(labels(actions)).toContain('Filter: Remove Missing alt text')
    expect(labels(actions)).not.toContain('Filter: Video')
    actions.find((entry) => entry.label === 'Clear filters')?.run()
    expect(navigate).toHaveBeenLastCalledWith({
      q: null,
      type: null,
      alt: null,
      size: null,
      orient: null,
      month: null,
    })
    actions.find((entry) => entry.label === 'Sort: Oldest')?.run()
    expect(navigate).toHaveBeenLastCalledWith({ sort: 'date-asc' })
  })

  it('has none in the Trash', () => {
    expect(urlActions(url({ folder: 'trash' }), navigate)).toEqual([])
  })
})

describe('suggestedActions', () => {
  it('takes the common actions that are offered, in order, capped', () => {
    const actions = commandActions(
      env({ targets: 1, isImplemented: () => true }),
    )
    expect(labels(suggestedActions(actions, 3))).toEqual([
      'Upload files',
      'Download',
      'Move to Trash',
    ])
  })
})

describe('folderEntries', () => {
  const folders: Folder[] = [
    { id: 4, name: 'Blog', parent: 0, ord: 1, color: null, count: 1 },
    { id: 1, name: 'Brand', parent: 0, ord: 0, color: '#ff0000', count: 1 },
    { id: 6, name: '2026', parent: 4, ord: 1, color: null, count: 8 },
    { id: 5, name: '2025', parent: 4, ord: 0, color: null, count: 6 },
    {
      id: 7,
      name: 'Spring campaign',
      parent: 6,
      ord: 0,
      color: null,
      count: 10,
    },
  ]

  it('lists All files, Uncategorized and the tree depth-first with parent paths', () => {
    const entries = folderEntries({ folders, openFolder: () => {} })
    expect(entries.map((entry) => [entry.label, entry.hint ?? ''])).toEqual([
      ['All files', ''],
      ['Uncategorized', ''],
      ['Brand', ''],
      ['Blog', ''],
      ['2025', 'Blog'],
      ['2026', 'Blog'],
      ['Spring campaign', 'Blog / 2026'],
    ])
  })

  it('opens the folder by id', () => {
    const openFolder = vi.fn()
    const entries = folderEntries({ folders, openFolder })
    entries.find((entry) => entry.label === 'Spring campaign')?.run()
    expect(openFolder).toHaveBeenCalledWith(7, 'Spring campaign')
    entries[1]?.run()
    expect(openFolder).toHaveBeenLastCalledWith(0, 'Uncategorized')
  })
})

describe('paletteResults', () => {
  const folders = folderEntries({
    folders: [
      { id: 4, name: 'Blog', parent: 0, ord: 0, color: null, count: 1 },
      {
        id: 6,
        name: 'Spring campaign',
        parent: 4,
        ord: 0,
        color: null,
        count: 1,
      },
    ],
    openFolder: () => {},
  })
  const actions = commandActions(env({ isImplemented: () => true }))
  const media = mediaEntries({
    items: [
      {
        id: 1088,
        title: 'press-release-spring-2026',
        filename: 'press-release-spring-2026.pdf',
        folder: 15,
      },
    ] as never,
    folderName: () => 'Press kit',
    openItem: () => {},
  })

  it('suggests common actions and top folders with no query', () => {
    const results = paletteResults('', { actions, folders, media })
    expect(results.map((result) => result.entry.label)).toEqual([
      'Upload files',
      'Keyboard shortcuts',
      'Toggle folder column',
      'All files',
      'Uncategorized',
      'Blog',
    ])
  })

  it('groups Actions, Go to folder, Media, with highlights', () => {
    const results = paletteResults('spri', { actions, folders, media })
    expect(
      results.map((result) => [result.entry.group, result.entry.label]),
    ).toEqual([
      ['folders', 'Spring campaign'],
      ['media', 'press-release-spring-2026'],
    ])
    expect(results[0]?.indices).toEqual([0, 1, 2, 3])
    expect(results[1]?.indices).toEqual([14, 15, 16, 17])
    expect(results[1]?.entry.hint).toBe(
      'press-release-spring-2026.pdf · Press kit',
    )
  })

  it('is empty when nothing matches', () => {
    expect(paletteResults('zzqq', { actions, folders, media: [] })).toEqual([])
  })
})

describe('a keystroke', () => {
  it('takes under 5 ms over 300 folders and 80 commands, building every source', () => {
    const words = [
      'Brand',
      'Blog',
      'Events',
      'Products',
      'Team',
      'Press',
      'Archive',
      'Spring',
      'Summer',
      'Outdoor',
    ]
    const folders: Folder[] = Array.from({ length: 300 }, (_, index) => ({
      id: index + 1,
      name: `${words[index % words.length]} ${index}`,
      // Three levels: every tenth folder is top level, the rest nest.
      parent: index % 10 === 0 ? 0 : index - (index % 10) + 1,
      ord: index,
      color: null,
      count: 1,
    }))
    const names = Array.from(
      { length: 80 },
      (_, index) => `feature${index}.action` as never,
    )
    const context = env({
      commands: names,
      isImplemented: () => true,
      info: (name) => ({
        label: `${words[Number(String(name).slice(7, -7)) % words.length]} ${String(name)}`,
        group: 'General',
      }),
    })
    const typed = 'spring campaign 2026'
    const times: number[] = []
    for (let round = 0; round < 5; round += 1) {
      for (let length = 1; length <= typed.length; length += 1) {
        const query = typed.slice(0, length)
        const start = performance.now()
        // What Palette.tsx does on every render.
        paletteResults(query, {
          actions: [
            ...commandActions(context),
            ...urlActions(DEFAULT_URL_STATE, () => {}),
          ],
          folders: folderEntries({ folders, openFolder: () => {} }),
          media: [],
        })
        times.push(performance.now() - start)
      }
    }
    times.sort((a, b) => a - b)
    const median = times[Math.floor(times.length / 2)] ?? 0
    reportTiming('palette keystroke, median', median, 5)
    expect(median).toBeLessThan(timingLimit(5, 500))
  })
})
