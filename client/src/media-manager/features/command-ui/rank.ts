// The palette's matching and ranking (system.md §4), pure.
//
// - Fuzzy subsequence matching, case-insensitive. An exact substring ranks
//   above any scattered match, and one at a word start above one inside a
//   word; scattered characters score more on word starts and in runs.
// - A match in the label is highlighted; a hint or keyword match ranks lower
//   and highlights nothing.
// - Per-group caps; with no query, the caller's suggestions instead.

export interface Match {
  score: number
  /** Indices of the matched characters in the text. */
  indices: number[]
}

const BOUNDARY = /[\s/:._\-–(“"']/

function isWordStart(text: string, index: number): boolean {
  if (index === 0) {
    return true
  }
  const before = text[index - 1] ?? ''
  const here = text[index] ?? ''
  // "camelCase" and "file2026" also start words.
  return (
    BOUNDARY.test(before) ||
    (before.toLowerCase() === before &&
      here.toUpperCase() === here &&
      here.toLowerCase() !== here) ||
    (/\D/.test(before) && /\d/.test(here))
  )
}

const EXACT = 1000
const EXACT_WORD_START = 500
const EXACT_PREFIX = 250

/**
 * How well `query` matches `text`, or null when some character of the query
 * isn't in it (in order). Spaces in the query are ignored for the
 * subsequence, so "new fol" finds "New folder".
 */
export function fuzzyMatch(query: string, text: string): Match | null {
  const needle = query.trim().toLowerCase()
  if (needle === '') {
    return { score: 0, indices: [] }
  }
  const haystack = text.toLowerCase()
  const exact = haystack.indexOf(needle)
  if (exact !== -1) {
    // Prefer a word-start occurrence over the first one.
    let at = exact
    for (
      let index = exact;
      index !== -1;
      index = haystack.indexOf(needle, index + 1)
    ) {
      if (isWordStart(text, index)) {
        at = index
        break
      }
    }
    const wordStart = isWordStart(text, at)
    return {
      score:
        EXACT +
        (wordStart ? EXACT_WORD_START : 0) +
        (at === 0 ? EXACT_PREFIX : 0) -
        at -
        (text.length - needle.length) * 0.1,
      indices: Array.from({ length: needle.length }, (_, i) => at + i),
    }
  }
  const indices: number[] = []
  let score = 0
  let from = 0
  for (const char of needle) {
    if (char === ' ') {
      continue
    }
    // Prefer the next word start that has the character, else the next one.
    let index = haystack.indexOf(char, from)
    if (index === -1) {
      return null
    }
    if (!isWordStart(text, index) && indices.at(-1) !== index - 1) {
      for (
        let next = haystack.indexOf(char, index + 1);
        next !== -1;
        next = haystack.indexOf(char, next + 1)
      ) {
        if (isWordStart(text, next)) {
          index = next
          break
        }
      }
    }
    if (isWordStart(text, index)) {
      score += 10
    } else if (indices.at(-1) === index - 1) {
      score += 6
    } else {
      score += 1
    }
    indices.push(index)
    from = index + 1
  }
  return { score: score - text.length * 0.01, indices }
}

/** Text split into runs, the matched ones marked. */
export function highlightParts(
  text: string,
  indices: readonly number[],
): { text: string; match: boolean }[] {
  if (indices.length === 0) {
    return [{ text, match: false }]
  }
  const marks = new Set(indices)
  const parts: { text: string; match: boolean }[] = []
  for (let index = 0; index < text.length; index += 1) {
    const match = marks.has(index)
    const last = parts.at(-1)
    if (last && last.match === match) {
      last.text += text[index]
    } else {
      parts.push({ text: text[index] ?? '', match })
    }
  }
  return parts
}

export interface Rankable {
  label: string
  /** Shown after the label (a folder's parent path); matched, not highlighted. */
  hint?: string
  /** Other words it should be found by ("dark" for the theme). */
  keywords?: string
}

export interface Ranked<T> {
  entry: T
  score: number
  /** Label indices to highlight. */
  indices: number[]
}

/** A hint or keyword match counts for this share of a label match. */
const SECONDARY_WEIGHT = 0.25

/**
 * The entries matching `query`, best first (ties keep the given order), at
 * most `cap` of them.
 */
export function rank<T extends Rankable>(
  query: string,
  entries: readonly T[],
  cap: number,
): Ranked<T>[] {
  const ranked: (Ranked<T> & { order: number })[] = []
  entries.forEach((entry, order) => {
    const label = fuzzyMatch(query, entry.label)
    if (label) {
      ranked.push({ entry, score: label.score, indices: label.indices, order })
      return
    }
    let secondary: Match | null = null
    for (const text of [entry.hint, entry.keywords]) {
      const match = text ? fuzzyMatch(query, text) : null
      // Scattered letters across a path or keyword list are noise.
      if (
        match &&
        match.score >= EXACT &&
        (!secondary || match.score > secondary.score)
      ) {
        secondary = match
      }
    }
    if (secondary) {
      ranked.push({
        entry,
        score: secondary.score * SECONDARY_WEIGHT,
        indices: [],
        order,
      })
    }
  })
  ranked.sort((a, b) => b.score - a.score || a.order - b.order)
  return ranked
    .slice(0, cap)
    .map(({ entry, score, indices }) => ({ entry, score, indices }))
}

/** Per-group caps (system.md §4). */
export const CAPS = { actions: 8, folders: 5, media: 6 } as const
