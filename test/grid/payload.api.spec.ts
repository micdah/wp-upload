import { gzipSync } from 'node:zlib'
import type { APIRequestContext } from '@playwright/test'
import {
  DEFAULT_SORT,
  SORT_KEYS,
  type SortKey,
} from '../../shared/library-api.ts'
import { stack } from '../support/env.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'

// The collection's gzip size per item on the small seed (ADR 0004: the whole collection is
// loaded at once). The body is gzipped here at a fixed level, so the number doesn't depend
// on the server's compression settings.

// The budgets guard against payload bloat per item (measured about 4.6 and 4.7 bytes).
const DEFAULT_SORT_BUDGET = 5.5
const ANY_SORT_BUDGET = 5.6

async function gzipBytesPerItem(
  request: APIRequestContext,
  sort: SortKey,
): Promise<number> {
  const response = await request.get(`api/library/collection?sort=${sort}`)
  expect(response.status(), `collection sorted by ${sort}`).toBe(200)
  const body = await response.body()
  const { total } = JSON.parse(body.toString()) as { total: number }
  expect(total, 'the seed has items').toBeGreaterThan(0)
  return gzipSync(body, { level: 6 }).length / total
}

test.beforeEach(async ({ request }) => {
  const login = await request.post('session', {
    data: { username: stack.loginUser, password: stack.loginPassword },
  })
  expect(login.status(), 'log in through POST session').toBe(200)
})

test('the collection in the default sort stays within its gzip bytes per item', async ({
  request,
}) => {
  const bytes = await gzipBytesPerItem(request, DEFAULT_SORT)
  test.info().annotations.push({
    type: 'gzip bytes per item',
    description: `${DEFAULT_SORT}: ${bytes.toFixed(2)}`,
  })
  expect(bytes).toBeLessThanOrEqual(DEFAULT_SORT_BUDGET)
})

test('the collection in every sort stays within its gzip bytes per item', async ({
  request,
}) => {
  const measured: Record<string, number> = {}
  for (const sort of SORT_KEYS) {
    measured[sort] = await gzipBytesPerItem(request, sort)
  }
  test.info().annotations.push({
    type: 'gzip bytes per item',
    description: JSON.stringify(measured),
  })
  const over = Object.entries(measured).filter(
    ([, bytes]) => bytes > ANY_SORT_BUDGET,
  )
  expect(over, `sorts over ${ANY_SORT_BUDGET} bytes per item`).toEqual([])
})
