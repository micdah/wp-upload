import { FolderTreeSchema } from '../../shared/schemas/index.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import { logInRequest } from '../support/session.ts'

// The folder tree through the app, from FileBird on the stack (the `small`
// seed's folders).

test('folders answers the FileBird tree', async ({ request }) => {
  await logInRequest(request)
  const response = await request.get('api/library/folders')
  expect(response.status()).toBe(200)
  const tree = FolderTreeSchema.parse(await response.json())
  expect(tree.folders.map((folder) => folder.name)).toEqual(
    expect.arrayContaining(['Products', 'Team', 'Blog']),
  )
})
