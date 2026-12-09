import { describe, expect, it, vi } from 'vitest'
import type { MoveItemInfo } from './moveOptions'
import { FOLLOW_LIMIT, readTargets, rereadTargets } from './moveTargets'

function info(id: number, folder = 1): MoveItemInfo {
  return { title: `Item ${id}`, filename: `${id}.jpg`, folder }
}

const range = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => from + index)

describe('readTargets', () => {
  it('reads every target of a small selection and follows them all', () => {
    const ids = [1, 2, 3]
    const read = readTargets(ids, (id) => (id === 2 ? null : info(id)))
    expect(read.items).toEqual([info(1), null, info(3)])
    expect(read.followed).toEqual([0, 1, 2])
    expect(read.missing).toEqual([1])
  })

  it('stops looking once FOLLOW_LIMIT targets are missing (select all at 50k)', () => {
    const ids = range(1, 50_000)
    const read = vi.fn((id: number) => (id <= 200 ? info(id) : null))
    const result = readTargets(ids, read)
    expect(read).toHaveBeenCalledTimes(200 + FOLLOW_LIMIT)
    expect(result.items).toHaveLength(50_000)
    expect(result.items.slice(0, 200).every((item) => item !== null)).toBe(true)
    expect(result.items.slice(200).every((item) => item === null)).toBe(true)
  })

  it('follows the first FOLLOW_LIMIT targets, cached or not', () => {
    const ids = range(1, 5000)
    const result = readTargets(ids, (id) => (id % 2 === 0 ? info(id) : null))
    expect(result.followed).toEqual(range(0, FOLLOW_LIMIT))
    // The followed ones that weren't cached (odd ids at even positions).
    expect(result.missing).toEqual(
      range(0, FOLLOW_LIMIT).filter((position) => position % 2 === 0),
    )
  })
})

describe('rereadTargets', () => {
  it('reads the changed positions again, and keeps the array when nothing changed', () => {
    const ids = [1, 2, 3]
    const before = [info(1), null, info(3)]
    const moved = rereadTargets(before, [0, 1], ids, (id) => info(id, 9))
    expect(moved).toEqual([info(1, 9), info(2, 9), info(3)])
    expect(rereadTargets(before, [0, 2], ids, (id) => info(id))).toBe(before)
  })
})
