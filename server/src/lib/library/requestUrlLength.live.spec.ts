import type { AxiosResponse } from 'axios'
import { afterEach, describe, expect, it } from 'vitest'
import { LIMITS } from '../../../../shared/library-api.ts'
import { wpAxios } from '../../config/wpClient.ts'
import { resetCacheForTests } from './cache.ts'
import { fetchMedia } from './normalise/items.ts'
import { pluginClient, resetPluginClientForTests } from './pluginClient.ts'

// The server asks WordPress for up to 100 items by id in one GET (`include=`
// to hydrate them, the plugin's `/usage?ids=`). Reverse proxies and web
// application firewalls cap the request line, the strictest commonly at
// 2 kB, so the longest such URL must stay under that whatever the ids are.
// Checked against the stack's WordPress behind its TLS-terminating proxy,
// which must answer it.

const live = process.env.WPU_LIVE === '1'

/** The longest URL, scheme and host included, the server may send. */
const URL_BOUND = 2048

/**
 * 100 ids of 10 digits: more posts than any WordPress site has (ids are
 * auto-increment), so the longest id lists the server can build.
 */
const LONGEST_IDS = Array.from(
  { length: LIMITS.itemIds },
  (_, index) => 9_999_999_999 - index,
)

/** Records the full URL of every request `run` sends through wpAxios. */
async function urlsOf(run: () => Promise<unknown>): Promise<string[]> {
  const urls: string[] = []
  const record = (response: AxiosResponse) => {
    // The Host header carries a non-default port; ClientRequest.host doesn't.
    const request = response.request as {
      protocol: string
      path: string
      getHeader(name: string): unknown
    }
    urls.push(
      `${request.protocol}//${request.getHeader('host')}${request.path}`,
    )
    return response
  }
  const interceptor = wpAxios.interceptors.response.use(record)
  try {
    await run()
  } finally {
    wpAxios.interceptors.response.eject(interceptor)
  }
  return urls
}

afterEach(() => {
  resetCacheForTests()
  resetPluginClientForTests()
})

describe.skipIf(!live)('id lists sent to WordPress, live', () => {
  it('keeps the longest hydration URL under 2 kB, and WordPress answers it', async () => {
    for (const view of ['tile', 'full'] as const) {
      let media: unknown[] = []
      const [url] = await urlsOf(async () => {
        media = await fetchMedia(LONGEST_IDS, view)
      })
      expect(media).toEqual([])
      expect(url).toContain('include=9999999999,')
      expect(url?.length, url).toBeLessThan(URL_BOUND)
    }
  })

  it('keeps the longest usage URL under 2 kB, and the plugin answers it', async () => {
    const urls = await urlsOf(() => pluginClient.usage(LONGEST_IDS))
    const url = urls.find((candidate) => candidate.includes('/usage'))
    expect(url).toContain('ids=9999999999')
    expect(url?.length, url).toBeLessThan(URL_BOUND)
  })
})
