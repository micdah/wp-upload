import { expect, apiTest as test } from '../support/fixtures.ts'
import { logInRequest } from '../support/session.ts'
import { wpJson } from '../support/wordpress.ts'

// `items/:id/download` streams the very file WordPress serves, as an
// attachment the browser never caches.

test('items/:id/download streams the file WordPress serves', async ({
  request,
}) => {
  await logInRequest(request)
  const [image] = await wpJson<
    { id: number; source_url: string; mime_type: string }[]
  >(
    request,
    'app',
    'GET',
    'wp/v2/media?media_type=image&per_page=1&_fields=id,source_url,mime_type',
  )
  expect(image, 'the seed has an image').toBeTruthy()
  const { id, source_url, mime_type } = image as {
    id: number
    source_url: string
    mime_type: string
  }

  const response = await request.get(`api/library/items/${id}/download`)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toBe(mime_type)
  expect(response.headers()['content-disposition']).toMatch(
    /^attachment; filename="/,
  )
  expect(response.headers()['cache-control']).toBe('private, no-store')
  const direct = await request.get(source_url)
  expect(direct.status()).toBe(200)
  expect((await response.body()).equals(await direct.body())).toBe(true)
})
