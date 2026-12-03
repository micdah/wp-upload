import { describe, expect, it } from 'vitest'
import { CAPS, fuzzyMatch, highlightParts, rank } from './rank'

describe('fuzzyMatch', () => {
  it('matches a subsequence, case-insensitively, ignoring spaces', () => {
    expect(fuzzyMatch('tfc', 'Toggle folder column')?.indices).toEqual([
      0, 7, 14,
    ])
    expect(fuzzyMatch('NEW FOL', 'New folder')).not.toBeNull()
    expect(fuzzyMatch('xyz', 'New folder')).toBeNull()
    // Order matters.
    expect(fuzzyMatch('fn', 'New folder')).toBeNull()
  })

  it('matches everything with an empty query', () => {
    expect(fuzzyMatch('  ', 'Anything')).toEqual({ score: 0, indices: [] })
  })

  it('ranks an exact substring above any scattered match', () => {
    const exact = fuzzyMatch('old', 'Bold colours')
    const scattered = fuzzyMatch('old', 'Open long document')
    expect(exact && scattered && exact.score > scattered.score).toBe(true)
  })

  it('ranks a substring at a word start above one inside a word', () => {
    const start = fuzzyMatch('port', 'Sort: Portrait')
    const inside = fuzzyMatch('port', 'Import files')
    expect(start && inside && start.score > inside.score).toBe(true)
    // …and highlights the word-start occurrence, not the first one.
    expect(fuzzyMatch('ing', 'Missing ingredients')?.indices).toEqual([
      8, 9, 10,
    ])
  })

  it('prefers word starts for scattered characters', () => {
    expect(fuzzyMatch('ti', 'Toggle inspector')?.indices).toEqual([0, 7])
  })
})

describe('highlightParts', () => {
  it('splits text into matched and unmatched runs', () => {
    expect(highlightParts('Spring campaign', [0, 1, 2, 3])).toEqual([
      { text: 'Spri', match: true },
      { text: 'ng campaign', match: false },
    ])
    expect(highlightParts('abc', [])).toEqual([{ text: 'abc', match: false }])
    expect(highlightParts('a-b', [0, 2])).toEqual([
      { text: 'a', match: true },
      { text: '-', match: false },
      { text: 'b', match: true },
    ])
  })
})

describe('rank', () => {
  const entries = [
    { label: 'Toggle folder column' },
    { label: 'New folder', keywords: 'create add' },
    { label: 'Folder menu' },
    { label: 'Spring campaign', hint: 'Blog / 2026' },
    { label: '2025', hint: 'Blog' },
    { label: 'Switch theme', keywords: 'dark light mode' },
  ]

  it('orders by score: word-start substrings first', () => {
    expect(rank('folder', entries, 10).map((r) => r.entry.label)).toEqual([
      'Folder menu',
      'New folder',
      'Toggle folder column',
    ])
  })

  it('finds entries by hint or keyword, ranked lower and not highlighted', () => {
    const results = rank('blog', entries, 10)
    expect(results.map((r) => r.entry.label)).toEqual([
      '2025',
      'Spring campaign',
    ])
    expect(results[0]?.indices).toEqual([])
    expect(rank('dark', entries, 10).map((r) => r.entry.label)).toEqual([
      'Switch theme',
    ])
    // Scattered letters across a hint don't count.
    expect(rank('bg', entries, 10)).toEqual([])
  })

  it('keeps the given order for ties and applies the cap', () => {
    const same = [
      { label: 'Alpha one' },
      { label: 'Alpha two' },
      { label: 'Alpha three' },
    ]
    expect(rank('alpha', same, 2).map((r) => r.entry.label)).toEqual([
      'Alpha one',
      'Alpha two',
    ])
  })

  it('has the caps of system.md §4', () => {
    expect(CAPS).toEqual({ actions: 8, folders: 5, media: 6 })
  })
})
