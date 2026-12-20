import { describe, expect, it } from 'vitest'
import { SEED_TRASHED, sampleDataset } from './seed'

const DAY_MS = 86_400_000

describe('sampleDataset', () => {
  it('keeps the seeded Trash items’ ages, whatever the date', () => {
    for (const now of [
      Date.parse('2026-11-20T18:00:00Z'),
      Date.parse('2030-06-01T12:00:00Z'),
    ]) {
      const trashed = sampleDataset({ withTrash: true, now }).items.filter(
        (item) => item.status === 'trash',
      )
      expect(trashed.map((item) => item.id).sort()).toEqual(
        Object.keys(SEED_TRASHED).map(Number).sort(),
      )
      const ageInDays = (id: number) =>
        Math.floor(
          (now - (trashed.find((item) => item.id === id)?.trashedAt ?? now)) /
            DAY_MS,
        )
      expect(ageInDays(1017)).toBe(10)
      expect(ageInDays(1026)).toBe(0)
    }
  })
})
