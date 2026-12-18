import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { facetsUncategorizedMissingAlt } from '../../../../shared/fixtures/index.ts'
import {
  FacetControlsSchema,
  FacetsSchema,
} from '../../../../shared/library-api.schema.ts'
import type { FacetControls, Facets } from '../../../../shared/library-api.ts'
import {
  callsTo,
  fakeLibrary,
  libraryApp,
  plugin,
  resetLibrary,
} from '../../lib/library/specSupport.ts'
import { isFacetControls } from './facets.ts'

// GET facets with `controls`, the counts for the filter controls.

const controls: FacetControls = {
  types: { image: 3, video: 1, audio: 0, document: 2 },
  missingAlt: 3,
  months: [
    { month: '2026-11', count: 2 },
    { month: '2026-06', count: 1 },
  ],
  sizes: { gt1: 2, gt5: 1 },
  orients: { landscape: 1, portrait: 1, square: 0 },
}

const withControls: Facets = { ...facetsUncategorizedMissingAlt, controls }

afterEach(async () => {
  await resetLibrary()
})

describe('GET facets controls', () => {
  it('passes the plugin’s controls through', async () => {
    fakeLibrary({ [plugin('GET', '/facets')]: () => withControls })
    const res = await request(libraryApp()).get('/facets?folder=0&alt=missing')
    expect(res.status).toBe(200)
    expect(FacetsSchema.parse(res.body)).toEqual(withControls)
  })

  it('answers without controls for an older plugin', async () => {
    fakeLibrary({
      [plugin('GET', '/facets')]: () => facetsUncategorizedMissingAlt,
    })
    const res = await request(libraryApp()).get('/facets?folder=0&alt=missing')
    expect(res.status).toBe(200)
    expect(res.body).not.toHaveProperty('controls')
    expect(FacetsSchema.parse(res.body)).toEqual(facetsUncategorizedMissingAlt)
  })

  it('drops malformed controls and keeps the rest', async () => {
    fakeLibrary({
      [plugin('GET', '/facets')]: () => ({
        ...withControls,
        controls: { ...controls, orients: { landscape: 1, portrait: -1 } },
      }),
    })
    const res = await request(libraryApp()).get('/facets?folder=0&alt=missing')
    expect(res.status).toBe(200)
    expect(res.body).not.toHaveProperty('controls')
    expect(FacetsSchema.parse(res.body)).toEqual(facetsUncategorizedMissingAlt)
  })

  it('caches the controls by rev with the rest', async () => {
    let rev = facetsUncategorizedMissingAlt.rev
    let gt1 = 2
    const spy = fakeLibrary({
      [plugin('GET', '/facets')]: () => ({
        ...withControls,
        rev,
        controls: { ...controls, sizes: { gt1, gt5: 1 } },
      }),
      [plugin('POST', '/media/trash')]: () => {
        rev = '1795867200009'
        gt1 = 1
        return { rev, results: [], remaining: [] }
      },
    })
    const app = libraryApp()
    const first = await request(app).get('/facets?folder=0&alt=missing')
    const cached = await request(app).get('/facets?alt=missing&folder=0')
    expect(cached.body).toEqual(first.body)
    expect(callsTo(spy, plugin('GET', '/facets'))).toHaveLength(1)

    const { pluginClient } = await import('../../lib/library/pluginClient.ts')
    await pluginClient.mediaTrash({ ids: [1] })
    const fresh = await request(app).get('/facets?folder=0&alt=missing')
    expect(fresh.body.controls.sizes).toEqual({ gt1: 1, gt5: 1 })
    expect(callsTo(spy, plugin('GET', '/facets'))).toHaveLength(2)
  })
})

describe('isFacetControls', () => {
  // Each case also goes through FacetControlsSchema, so the guard can't drift from it.
  it.each([
    ['the full controls', controls, true],
    ['no months', { ...controls, months: [] }, true],
    ['an unknown extra key', { ...controls, extra: 1 }, true],
    ['null', null, false],
    ['an array', [], false],
    ['no types', { ...controls, types: undefined }, false],
    ['a fractional count', { ...controls, missingAlt: 1.5 }, false],
    ['a negative count', { ...controls, missingAlt: -1 }, false],
    ['an unsafe integer', { ...controls, missingAlt: 2 ** 53 }, false],
    ['a string count', { ...controls, sizes: { gt1: '2', gt5: 1 } }, false],
    [
      'a bad month',
      { ...controls, months: [{ month: '2026-13', count: 1 }] },
      false,
    ],
    [
      'an empty month',
      { ...controls, months: [{ month: '2026-11', count: 0 }] },
      false,
    ],
    ['a null month entry', { ...controls, months: [null] }, false],
    ['months not a list', { ...controls, months: {} }, false],
    [
      'a missing orientation',
      { ...controls, orients: { landscape: 1 } },
      false,
    ],
  ])('%s: %s', (_name, value, valid) => {
    expect(FacetControlsSchema.safeParse(value).success).toBe(valid)
    expect(isFacetControls(value)).toBe(valid)
  })
})
