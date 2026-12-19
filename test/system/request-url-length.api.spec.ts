import type { AxiosResponse } from 'axios'
import { LIMITS } from '../../shared/library-api.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import { useStackEnv } from '../support/server-in-process.ts'

// The server asks WordPress for up to 100 items by id in one GET (`include=`
// to hydrate them, the plugin's `/usage?ids=`). Reverse proxies and web
// application firewalls cap the request line, the strictest commonly at
// 2 kB, so the longest such URL must stay under that whatever the ids are,
// and WordPress must answer it. The server's own modules send them here, so
// the URLs they build can be read off its WordPress client.

useStackEnv()
const { wpAxios } = await import('../../server/src/config/wpClient.ts')
const { fetchMedia } = await import(
  '../../server/src/lib/library/normalise/items.ts'
)
const { pluginClient } = await import(
  '../../server/src/lib/library/pluginClient.ts'
)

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

/** The full URL of every request `run` sends through the server's client. */
async function urlsOf(run: () => Promise<unknown>): Promise<string[]> {
  const urls: string[] = []
  const record = (response: AxiosResponse) => {
    // The Host header carries a non-default port; ClientRequest.host doesn't.
    const sent = response.request as {
      protocol: string
      path: string
      getHeader(name: string): unknown
    }
    urls.push(`${sent.protocol}//${sent.getHeader('host')}${sent.path}`)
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

test('the longest hydration URL stays under 2 kB, and WordPress answers it', async () => {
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

test('the longest usage URL stays under 2 kB, and the plugin answers it', async () => {
  const urls = await urlsOf(() => pluginClient.usage(LONGEST_IDS))
  const url = urls.find((candidate) => candidate.includes('/usage'))
  expect(url).toContain('ids=9999999999')
  expect(url?.length, url).toBeLessThan(URL_BOUND)
})
