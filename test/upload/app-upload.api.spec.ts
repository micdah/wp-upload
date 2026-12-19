import {
  FolderTreeSchema,
  UploadCheckResponseSchema,
  UploadJobListSchema,
} from '../../shared/library-api.schema.ts'
import { deleteItems, uploadThroughApp } from '../support/app-api.ts'
import { expect, apiTest as test } from '../support/fixtures.ts'
import { logInRequest } from '../support/session.ts'
import { solidPng, TestData, uniqueName } from '../support/wordpress.ts'

// Upload jobs through the app: a file filed into a FileBird folder, the
// duplicate check that finds it, and the job list every tab reconnects to.

let data = new TestData()

test.beforeEach(async ({ request }) => {
  data = new TestData()
  await logInRequest(request)
})

test.afterEach(async () => {
  await data.remove()
})

test('uploads a file into a folder, and upload/check finds it', async ({
  request,
}) => {
  const tree = FolderTreeSchema.parse(
    await (await request.get('api/library/folders')).json(),
  )
  const folder = tree.folders[0]?.id as number
  const name = `${uniqueName('upload')}.png`
  const job = await uploadThroughApp(
    request,
    { name, mimeType: 'image/png', buffer: solidPng(320, 200) },
    folder,
  )
  expect(job.state, JSON.stringify(job.error)).toBe('succeeded')
  const id = job.result?.item.id as number
  data.add(() => deleteItems(request, [id]))
  expect(job.progress?.unit).toBe('bytes')
  expect(job.result?.item.kind).toBe('image')
  expect(job.result?.folder).toEqual({
    id: folder,
    assigned: true,
    message: null,
  })
  expect(job.result?.item.folder).toBe(folder)

  const check = await request.get(
    `api/library/upload/check?filename=${encodeURIComponent(name)}`,
  )
  expect(check.status()).toBe(200)
  const body = UploadCheckResponseSchema.parse(await check.json())
  expect(body.duplicate).toBe(true)
  expect(body.matches.map((match) => match.id)).toContain(id)
})

test('a finished upload stays listed for other tabs until it is removed', async ({
  request,
}) => {
  const name = `${uniqueName('listed')}.png`
  const job = await uploadThroughApp(request, {
    name,
    mimeType: 'image/png',
    buffer: solidPng(96, 64),
  })
  expect(job.state, JSON.stringify(job.error)).toBe('succeeded')
  data.add(() => deleteItems(request, [job.result?.item.id as number]))

  const listed = async () =>
    UploadJobListSchema.parse(
      await (await request.get('api/library/upload/jobs')).json(),
    ).jobs
  expect((await listed()).find((entry) => entry.id === job.id)).toMatchObject({
    state: 'succeeded',
    filename: name,
    mime: 'image/png',
    folder: null,
  })

  const removed = await request.delete(`api/library/upload/jobs/${job.id}`)
  expect(removed.status()).toBe(204)
  expect((await listed()).map((entry) => entry.id)).not.toContain(job.id)
})
