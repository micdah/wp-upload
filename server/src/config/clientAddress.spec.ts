import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { listenerFor } from '../lib/library/specSupport.ts'
import { createRouter } from '../lib/router.ts'
import { clientAddress, isSecure } from './clientAddress.ts'
import { env, type TrustProxy } from './env.ts'

const router = createRouter()
router.get('/', (c) =>
  c.json({ address: clientAddress(c), secure: isSecure(c) }),
)
const app = listenerFor(router)

const originalTrustProxy = env.trustProxy
afterEach(() => {
  env.trustProxy = originalTrustProxy
})

// Supertest connects from the loopback address, as a local proxy would.
async function seenWith(setting: TrustProxy, headers: Record<string, string>) {
  env.trustProxy = setting
  const res = await request(app).get('/').set(headers)
  return res.body as { address: string; secure: boolean }
}

const FORWARDED = {
  'X-Forwarded-For': '203.0.113.9, 198.51.100.7, 10.0.0.2',
  'X-Forwarded-Proto': 'https',
}

describe('client address', () => {
  it.each<[string, TrustProxy, string | RegExp]>([
    ['no proxy', false, /127\.0\.0\.1$/],
    ['one hop', 1, '10.0.0.2'],
    ['two hops', 2, '198.51.100.7'],
    ['the loopback proxy', ['loopback'], '10.0.0.2'],
    ['listed subnets', ['loopback', '10.0.0.0/8'], '198.51.100.7'],
    ['every proxy', true, '203.0.113.9'],
  ])(
    'is the first untrusted hop with %s trusted',
    async (_name, setting, expected) => {
      const { address } = await seenWith(setting, FORWARDED)
      expect(address).toMatch(expected)
    },
  )
})

describe('HTTPS detection', () => {
  it.each<[TrustProxy, boolean]>([
    [false, false],
    [1, true],
    [['loopback'], true],
    [['10.0.0.0/8'], false],
    [true, true],
  ])(
    'with TRUST_PROXY %j believes X-Forwarded-Proto: %s',
    async (setting, expected) => {
      expect((await seenWith(setting, FORWARDED)).secure).toBe(expected)
    },
  )

  it('reads the client’s own hop of a list', async () => {
    const { secure } = await seenWith(1, { 'X-Forwarded-Proto': 'http, https' })
    expect(secure).toBe(false)
  })
})
