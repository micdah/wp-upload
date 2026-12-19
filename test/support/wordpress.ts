import { crc32, deflateSync } from 'node:zlib'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'
import { stackEnv } from './env.ts'
import { expect } from './fixtures.ts'
import { appSettled } from './settled.ts'

// The specs' direct line to the stack's WordPress, beside the app: test data
// owned by a chosen user, and checks of what WordPress itself stored. PHP
// (FileBird's own functions) runs through the dev mu-plugin's
// administrator-only eval route.

/**
 * Who calls: `app` is the app's own WordPress user (an Editor unless the
 * role variant says otherwise), `author` the separate Author user, `admin`
 * the administrator.
 */
export type WpUser = 'app' | 'author' | 'admin'

function authorization(user: WpUser): string {
  const env = stackEnv()
  const [login, password] =
    user === 'app'
      ? [env.appUser, env.appPassword]
      : user === 'author'
        ? [env.authorUser, env.authorPassword]
        : [env.adminUser, env.adminAppPassword]
  return `Basic ${Buffer.from(`${login}:${password}`).toString('base64')}`
}

/** A WordPress REST route (`wp/v2/media`) on the stack. */
export function wpRoute(path: string): string {
  return `${stackEnv().wordpressUrl}/wp-json/${path}`
}

/** One REST call as `user`. */
export async function wp(
  request: APIRequestContext,
  user: WpUser,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  data?: unknown,
): Promise<APIResponse> {
  return request.fetch(wpRoute(path), {
    method,
    headers: { Authorization: authorization(user) },
    data,
  })
}

/** One REST call as `user` that must succeed; its JSON. */
export async function wpJson<T>(
  request: APIRequestContext,
  user: WpUser,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  data?: unknown,
): Promise<T> {
  const response = await wp(request, user, method, path, data)
  expect(
    response.ok(),
    `${method} ${path} as ${user}: ${response.status()} ${await response.text()}`,
  ).toBe(true)
  return (await response.json()) as T
}

/** The WordPress user id behind `user`. */
export async function wpUserId(
  request: APIRequestContext,
  user: WpUser,
): Promise<number> {
  return (await wpJson<{ id: number }>(request, user, 'GET', 'wp/v2/users/me'))
    .id
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

/** A small solid-colour RGB PNG, so WordPress makes a real image item. */
export function solidPng(width: number, height: number): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // RGB
  const red = Math.floor(Math.random() * 256)
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x++) {
    row.set([red, 120, 200], 1 + x * 3)
  }
  const pixels = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

/**
 * A unique name a search finds on its own: letters and digits only, since
 * WordPress splits search terms at separators.
 */
export function uniqueName(prefix: string): string {
  return `${prefix}${Math.random().toString(36).slice(2, 10)}`
}

/** Uploads `<name>.png` as `user`, who then owns it; its attachment id. */
export async function uploadImage(
  request: APIRequestContext,
  user: WpUser,
  name: string,
  width = 96,
  height = 64,
): Promise<number> {
  const response = await request.post(wpRoute('wp/v2/media'), {
    headers: {
      Authorization: authorization(user),
      'Content-Type': 'image/png',
      'Content-Disposition': `attachment; filename="${name}.png"`,
    },
    data: solidPng(width, height),
  })
  expect(response.status(), `upload ${name}.png as ${user}`).toBe(201)
  return ((await response.json()) as { id: number }).id
}

/** Deletes an attachment for good, from the Trash too; gone already is fine. */
export async function deleteMedia(
  request: APIRequestContext,
  id: number,
): Promise<void> {
  const response = await wp(
    request,
    'admin',
    'DELETE',
    `wp/v2/media/${id}?force=true`,
  )
  expect([200, 404, 410], `clean up attachment ${id}`).toContain(
    response.status(),
  )
}

/**
 * The attachments a search for `name` finds, in any status (an upload's
 * title is its file name without the extension).
 */
export async function mediaNamed(
  request: APIRequestContext,
  name: string,
): Promise<number[]> {
  const found = await wpJson<{ id: number }[]>(
    request,
    'admin',
    'GET',
    `wp/v2/media?search=${encodeURIComponent(name)}&status=inherit,private,trash&_fields=id`,
  )
  return found.map((entry) => entry.id)
}

/** Deletes every attachment a search for `name` finds. */
export async function deleteMediaNamed(
  request: APIRequestContext,
  name: string,
): Promise<void> {
  for (const id of await mediaNamed(request, name)) {
    await deleteMedia(request, id)
  }
}

export type WpMedia = {
  id: number
  status: string
  author: number
  post: number | null
  caption: { raw: string }
  title: { raw: string }
}

/** WordPress's own record of an attachment (edit context), or null when gone. */
export async function wpMedia(
  request: APIRequestContext,
  id: number,
): Promise<WpMedia | null> {
  const response = await wp(
    request,
    'admin',
    'GET',
    `wp/v2/media/${id}?context=edit`,
  )
  if (response.status() === 404) {
    return null
  }
  expect(response.ok(), `read attachment ${id}`).toBe(true)
  return (await response.json()) as WpMedia
}

/** Creates a post as `user`; its id. */
export async function createPost(
  request: APIRequestContext,
  user: WpUser,
  post: { title: string; status: 'draft' | 'publish' | 'private' },
): Promise<number> {
  return (
    await wpJson<{ id: number }>(request, user, 'POST', 'wp/v2/posts', post)
  ).id
}

/** Deletes a post for good; gone already is fine. */
export async function deletePost(
  request: APIRequestContext,
  id: number,
): Promise<void> {
  const response = await wp(
    request,
    'admin',
    'DELETE',
    `wp/v2/posts/${id}?force=true`,
  )
  expect([200, 404, 410], `clean up post ${id}`).toContain(response.status())
}

/** Runs PHP inside WordPress (as `wp eval` does) and returns what it printed. */
export async function wpEval(
  request: APIRequestContext,
  php: string,
): Promise<string> {
  return (
    await wpJson<{ output: string }>(
      request,
      'admin',
      'POST',
      'wpu-dev/v1/eval',
      {
        php,
      },
    )
  ).output
}

/**
 * Creates a top-level folder in one user's own tree, the tree FileBird's
 * per-user mode shows that user, through FileBird's own function. Its id.
 */
export async function createUserFolder(
  request: APIRequestContext,
  owner: number,
  name: string,
): Promise<number> {
  const output = await wpEval(
    request,
    `$folder = \\FileBird\\Model\\Folder::newFolder(${JSON.stringify(name)}, 0, ${owner});
     echo is_array($folder) ? (int) $folder['id'] : 0;`,
  )
  const id = Number(output)
  expect(id, `create ${owner}'s folder "${name}"`).toBeGreaterThan(0)
  return id
}

/** Files attachments into one user's folder, through FileBird's own function. */
export async function fileIntoUserFolder(
  request: APIRequestContext,
  owner: number,
  folder: number,
  ids: number[],
): Promise<void> {
  await wpEval(
    request,
    `\\FileBird\\Model\\Folder::setFoldersForPosts(${JSON.stringify(ids)}, ${folder}, true, ${owner});`,
  )
}

/**
 * Deletes a folder through FileBird's own function (its files stay, unfiled).
 * That function fires no hook, so the library rev is bumped by hand: the
 * app's server then stops serving the cached tree.
 */
export async function deleteFolder(
  request: APIRequestContext,
  id: number,
): Promise<void> {
  await wpEval(
    request,
    `\\FileBird\\Model\\Folder::deleteFolderAndItsChildren(${id});
     \\WpUpload\\Companion\\Rev::bump();`,
  )
}

/** Deletes every folder of that name, in any user's tree, as deleteFolder does. */
export async function deleteFoldersNamed(
  request: APIRequestContext,
  name: string,
): Promise<void> {
  await wpEval(
    request,
    `global $wpdb;
     $ids = $wpdb->get_col($wpdb->prepare("SELECT id FROM {$wpdb->prefix}fbv WHERE name = %s", ${JSON.stringify(name)}));
     foreach ($ids as $id) {
       \\FileBird\\Model\\Folder::deleteFolderAndItsChildren((int) $id);
     }
     if ($ids) {
       \\WpUpload\\Companion\\Rev::bump();
     }`,
  )
}

/**
 * Leaves the app before cleanup deletes or changes what it shows: the app
 * would refetch it, and the browser logs the 404s as console errors. The
 * app's own requests finish first, so cleanup can't race a save the test
 * started; one a failure left hanging doesn't stop the cleanup.
 */
export async function leaveApp(page: Page): Promise<void> {
  if (page.url() !== 'about:blank') {
    await appSettled(page).catch(() => undefined)
  }
  await page.goto('about:blank')
}

/**
 * What a test created, as steps that remove it again. `remove()` runs them
 * newest first and runs every one even when another fails, so a failure
 * halfway through setting up or cleaning up leaks nothing.
 */
export class TestData {
  private steps: (() => Promise<void>)[] = []

  add(step: () => Promise<void>): void {
    this.steps.push(step)
  }

  async remove(): Promise<void> {
    const steps = this.steps.reverse()
    this.steps = []
    const failures: unknown[] = []
    for (const step of steps) {
      try {
        await step()
      } catch (error) {
        failures.push(error)
      }
    }
    if (failures.length > 0) {
      throw failures[0]
    }
  }
}
