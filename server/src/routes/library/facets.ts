import { Router } from 'express'
import {
  type FacetControls,
  type Facets,
  MONTH_PATTERN,
  ORIENTATIONS,
  SIZE_FILTERS,
  TYPE_FILTERS,
} from '../../../../shared/library-api.ts'
import { serveCachedRead } from '../../lib/library/cache.ts'
import { asyncRoute } from '../../lib/library/errors.ts'
import { pluginClient } from '../../lib/library/pluginClient.ts'
import { requireFeature } from './bootstrap.ts'
import { parseCollectionQuery } from './collection.ts'

// GET facets (server-api.md §7.4): counts for the same query as collection.

export const facetsRouter = Router()

const monthPattern = new RegExp(MONTH_PATTERN)

function isCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

function hasCounts(value: unknown, keys: readonly string[]): boolean {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return keys.every((key) => isCount(record[key]))
}

/** Whether `value` has the shape of FacetControls (FacetControlsSchema, without zod at runtime). */
export function isFacetControls(value: unknown): value is FacetControls {
  if (typeof value !== 'object' || value === null) return false
  const controls = value as Record<string, unknown>
  return (
    hasCounts(controls.types, TYPE_FILTERS) &&
    isCount(controls.missingAlt) &&
    Array.isArray(controls.months) &&
    controls.months.every(
      (entry) =>
        typeof entry?.month === 'string' &&
        monthPattern.test(entry.month) &&
        isCount(entry.count) &&
        entry.count > 0,
    ) &&
    hasCounts(controls.sizes, SIZE_FILTERS) &&
    hasCounts(controls.orients, ORIENTATIONS)
  )
}

/**
 * The plugin's answer, with `controls` (D67) only when it is well-formed: a
 * malformed one is dropped, so the client falls back to `folder` and `months`
 * as it does with an older plugin.
 */
export function withValidControls(facets: Facets): Facets {
  if (facets.controls === undefined || isFacetControls(facets.controls)) {
    return facets
  }
  const { controls: _malformed, ...rest } = facets
  return rest
}

facetsRouter.get(
  '/facets',
  requireFeature('facets'),
  asyncRoute(async (req, res) => {
    const { params, key } = parseCollectionQuery(req)
    await serveCachedRead(req, res, 'facets', key, async () =>
      withValidControls(await pluginClient.facets(params)),
    )
  }),
)
