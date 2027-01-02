import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'

// The API docs in the production image, under its sub-path: the page needs a login, loads
// nothing from other hosts (script there could use the session), and can send requests.

test('the API docs need a login', async ({ request }) => {
  expect((await request.get('api/docs')).status()).toBe(401)
  expect((await request.get('api/openapi.json')).status()).toBe(401)
})

test('the API docs list the routes and send requests, all under the sub-path', async ({
  page,
  baseURL,
}) => {
  await logIn(page)
  const outside: string[] = []
  page.on('request', (request) => {
    const url = request.url()
    if (!url.startsWith(baseURL as string) && !url.startsWith('data:')) {
      outside.push(url)
    }
  })

  await page.goto('./api/docs')
  const revision = page.locator('.opblock', {
    has: page.locator('[data-path="/api/library/rev"]'),
  })
  await revision.getByText('The library revision').click()
  await revision.getByRole('button', { name: 'Try it out' }).click()
  const answer = page.waitForResponse('**/api/library/rev')
  await revision.getByRole('button', { name: 'Execute' }).click()

  expect((await answer).status()).toBe(200)
  await expect(revision.locator('.live-responses-table')).toContainText('200')
  expect(outside, 'requests outside the sub-path').toEqual([])
})
