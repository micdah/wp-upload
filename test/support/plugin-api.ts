import { crc32, deflateSync } from 'node:zlib'
import { expect, request } from '@playwright/test'
import type { z } from 'zod'
import {
  CollectionResponseSchema,
  FacetsSchema,
  FolderTreeSchema,
  PluginInfoSchema,
  PluginMaintenanceResponseSchema,
  WpRestErrorSchema,
  type WpuFieldSchema,
} from '../../shared/library-api.schema.ts'
import { stack } from './env.ts'

// The stack's WordPress over HTTP, for the API specs of the companion plugin (`wp-upload/v1`)
// and core's REST routes: calls as the Editor app user, the Author, the administrator or
// anonymously (Application Passwords, as the app's server sends them), schema-checked reads,
// the dev mu-plugin's variant and eval routes (dev/wordpress/mu-plugins/wpu-dev.php), and test
// images.

// Response bodies are checked with the zod schemas or field by field.
// biome-ignore lint/suspicious/noExplicitAny: JSON from WordPress, narrowed by the assertions.
export type Json = any

export interface Credentials {
  user: string
  password: string
}

export const editorLogin: Credentials = {
  user: stack.appUser,
  password: stack.appPassword,
}
export const authorLogin: Credentials = {
  user: stack.authorUser,
  password: stack.authorPassword,
}
export const adminLogin: Credentials = {
  user: stack.adminUser,
  password: stack.adminAppPassword,
}

export const PLUGIN = '/wp-upload/v1'

export interface Reply {
  status: number
  headers: Headers
  /** The parsed JSON, else the text (a non-JSON answer is itself what a test reports). */
  body: Json
  text: string
  bytes: Buffer
}

export interface SendOptions {
  method?: string
  /** Basic auth with these credentials; none for null or undefined. */
  as?: Credentials | null
  headers?: Record<string, string>
  /** Sent as JSON. */
  json?: unknown
  /** Sent as is, labelled JSON unless `headers` say otherwise (malformed body checks). */
  raw?: string | Buffer
  form?: FormData
  /** 0 answers a redirect itself instead of following it. */
  maxRedirects?: number
}

export function basicAuth(as: Credentials): string {
  return `Basic ${Buffer.from(`${as.user}:${as.password}`).toString('base64')}`
}

/** A WordPress URL: `/wp-json/...` for a REST route, else a page such as `/wp-admin/`. */
export function wpUrl(
  path: string,
  query?: Record<string, string | number>,
): string {
  const target = new URL(`${stack.wordpressUrl}${path}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    target.searchParams.set(key, String(value))
  }
  return target.toString()
}

/** One request, on a fresh context: no cookie a former response set rides along. */
export async function send(
  url: string,
  options: SendOptions = {},
): Promise<Reply> {
  const headers: Record<string, string> = {}
  if (options.as) {
    headers.Authorization = basicAuth(options.as)
  }
  let data: string | Buffer | undefined
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json'
    data = JSON.stringify(options.json)
  } else if (options.raw !== undefined) {
    headers['Content-Type'] = 'application/json'
    // A Buffer: Playwright would JSON-encode a string that isn't valid JSON.
    data =
      typeof options.raw === 'string' ? Buffer.from(options.raw) : options.raw
  }
  Object.assign(headers, options.headers)
  const context = await request.newContext()
  try {
    const response = await context.fetch(url, {
      method: options.method ?? 'GET',
      headers,
      data,
      multipart: options.form,
      maxRedirects: options.maxRedirects,
      timeout: 0,
    })
    const bytes = await response.body()
    const text = bytes.toString('utf8')
    let body: Json = text
    try {
      body = text === '' ? null : JSON.parse(text)
    } catch {
      // keep the text
    }
    const responseHeaders = new Headers()
    for (const { name, value } of response.headersArray()) {
      responseHeaders.append(name, value)
    }
    return {
      status: response.status(),
      headers: responseHeaders,
      body,
      text,
      bytes,
    }
  } finally {
    await context.dispose()
  }
}

export interface RestOptions {
  /** Defaults to the Editor app user; null calls anonymously. */
  as?: Credentials | null
  body?: unknown
  form?: FormData
  headers?: Record<string, string>
  query?: Record<string, string | number>
}

/** A REST call; `path` starts with the namespace, e.g. `/wp-upload/v1/rev`. */
export function rest(
  method: string,
  path: string,
  options: RestOptions = {},
): Promise<Reply> {
  return send(wpUrl(`/wp-json${path}`, options.query), {
    method,
    as: options.as === undefined ? editorLogin : options.as,
    json: options.body,
    form: options.form,
    headers: options.headers,
  })
}

/** A call to the plugin's own routes (`/wp-upload/v1`). */
export function plugin(
  method: string,
  route: string,
  options?: RestOptions,
): Promise<Reply> {
  return rest(method, `${PLUGIN}${route}`, options)
}

export interface Client {
  get(path: string, query?: Record<string, string | number>): Promise<Reply>
  post(
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<Reply>
  patch(path: string, body?: unknown): Promise<Reply>
  del(path: string): Promise<Reply>
  /** Sends `raw` as the body as is (malformed JSON checks). */
  raw(method: string, path: string, raw: string): Promise<Reply>
}

/** REST calls as one user (null: anonymous). */
export function client(as: Credentials | null): Client {
  const route = (path: string, query?: Record<string, string | number>) =>
    wpUrl(`/wp-json${path}`, query)
  return {
    get: (path, query) => send(route(path, query), { as }),
    post: (path, body, headers) =>
      send(route(path), { method: 'POST', as, json: body, headers }),
    patch: (path, body) =>
      send(route(path), { method: 'PATCH', as, json: body ?? {} }),
    del: (path) => send(route(path), { method: 'DELETE', as }),
    raw: (method, path, raw) => send(route(path), { method, as, raw }),
  }
}

export const editor = client(editorLogin)
export const author = client(authorLogin)
export const anonymous = client(null)

/** Parses with a zod schema, failing the test with zod's message. */
export function parse<S extends z.ZodType>(
  schema: S,
  value: unknown,
): z.infer<S> {
  const result = schema.safeParse(value)
  if (!result.success) {
    throw new Error(
      `Schema mismatch: ${result.error.message}\n${JSON.stringify(value).slice(0, 2000)}`,
    )
  }
  return result.data
}

/** A `wpu_*` (or core) error with this status and code. */
export function expectError(reply: Reply, status: number, code: string): void {
  expect(
    { status: reply.status, code: reply.body?.code },
    JSON.stringify(reply.body).slice(0, 500),
  ).toEqual({ status, code })
  parse(WpRestErrorSchema, reply.body)
  expect(reply.body.data?.status).toBe(status)
}

/** `api >= wanted` within the major (never equality, so newer plugins pass). */
export function apiAtLeast(api: string, wanted: string): boolean {
  const [major = 0, minor = 0] = api.split('.').map(Number)
  const [wantedMajor = 0, wantedMinor = 0] = wanted.split('.').map(Number)
  return major === wantedMajor && minor >= wantedMinor
}

export type Query = Record<string, string | number>

export async function info(user: Client = editor) {
  const reply = await user.get(`${PLUGIN}/info`)
  expect(reply.status, JSON.stringify(reply.body)).toBe(200)
  return parse(PluginInfoSchema, reply.body)
}

/** Whether the installed plugin lists `feature` in /info (older releases lack newer ones). */
export async function hasFeature(feature: string): Promise<boolean> {
  return (await info()).features.includes(feature as never)
}

export async function collection(query: Query = {}, user: Client = editor) {
  const reply = await user.get(`${PLUGIN}/collection`, query)
  expect(reply.status, JSON.stringify(reply.body).slice(0, 500)).toBe(200)
  return parse(CollectionResponseSchema, reply.body)
}

export async function facets(query: Query = {}, user: Client = editor) {
  const reply = await user.get(`${PLUGIN}/facets`, query)
  expect(reply.status, JSON.stringify(reply.body).slice(0, 500)).toBe(200)
  return parse(FacetsSchema, reply.body)
}

export async function folderTree(user: Client = editor) {
  const reply = await user.get(`${PLUGIN}/folders`)
  expect(reply.status, JSON.stringify(reply.body).slice(0, 500)).toBe(200)
  return parse(FolderTreeSchema, reply.body)
}

export interface Row {
  id: number
  width: number
  height: number
  kind: number
}

export function toRows(flat: number[]): Row[] {
  const rows: Row[] = []
  for (let index = 0; index < flat.length; index += 4) {
    rows.push({
      id: flat[index] ?? 0,
      width: flat[index + 1] ?? 0,
      height: flat[index + 2] ?? 0,
      kind: flat[index + 3] ?? 0,
    })
  }
  return rows
}

export async function ids(
  query: Query = {},
  user: Client = editor,
): Promise<number[]> {
  return toRows((await collection(query, user)).rows).map((row) => row.id)
}

export interface Hydrated {
  id: number
  title: { raw?: string; rendered: string }
  alt_text: string
  date: string
  mime_type: string
  author: number
  wpu: z.infer<typeof WpuFieldSchema>
}

/**
 * Items through core's `/wp/v2/media?include=` with the `wpu` field (as the server hydrates
 * them), by id. Ids core doesn't return are missing from the map.
 */
export async function hydrate(
  itemIds: number[],
  user: Client = editor,
  status = 'inherit,private',
): Promise<Map<number, Hydrated>> {
  const items = new Map<number, Hydrated>()
  for (let start = 0; start < itemIds.length; start += 100) {
    const chunk = itemIds.slice(start, start + 100)
    const reply = await user.get('/wp/v2/media', {
      include: chunk.join(','),
      per_page: 100,
      orderby: 'include',
      status,
      _fields: 'id,title,alt_text,date,mime_type,author,wpu',
    })
    expect(reply.status, JSON.stringify(reply.body).slice(0, 500)).toBe(200)
    for (const item of reply.body as Hydrated[]) {
      items.set(item.id, item)
    }
  }
  return items
}

/** Runs maintenance steps until the media index is `ready`. */
export async function ensureMediaIndexReady(
  user: Client = editor,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const reply = await user.post(`${PLUGIN}/maintenance/step`, {
      budgetMs: 10000,
    })
    expect(reply.status, JSON.stringify(reply.body)).toBe(200)
    const step = parse(PluginMaintenanceResponseSchema, reply.body)
    if (step.index.media.state === 'ready' && !step.locked) {
      return
    }
  }
  throw new Error('The media index did not become ready')
}

/**
 * Runs maintenance steps until the plugin has nothing left to do (`more` is false), so tests
 * don't depend on how far a backfill got.
 */
export async function drainMaintenance(user: Client = editor): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const reply = await user.post(`${PLUGIN}/maintenance/step`, {
      budgetMs: 10000,
    })
    expect(reply.status, JSON.stringify(reply.body)).toBe(200)
    const step = parse(PluginMaintenanceResponseSchema, reply.body)
    if (!step.locked && !step.more) {
      return
    }
  }
  throw new Error('Maintenance did not finish')
}

// The stack's variants. They are stack-wide: a test that switches one switches back
// (`resetVariant`) when it is done, also after a failure.

export interface Variant {
  trash?: 'on' | 'off'
  filebird?: 'on' | 'off'
  peruser?: 'on' | 'off'
  vp?: 'on' | 'off'
  role?: 'editor' | 'author'
}

export const DEFAULT_VARIANT: Required<Variant> = {
  trash: 'off',
  filebird: 'on',
  peruser: 'off',
  vp: 'on',
  role: 'editor',
}

/** Switches the given variants; the others stay as they are. */
export async function setVariant(variant: Variant): Promise<void> {
  const reply = await rest('POST', '/wpu-dev/v1/variant', { body: variant })
  expect(reply.status, `switch ${JSON.stringify(variant)}: ${reply.text}`).toBe(
    200,
  )
}

export function resetVariant(): Promise<void> {
  return setVariant(DEFAULT_VARIANT)
}

/** Runs PHP inside WordPress (as `wp eval` does, as no user) and returns what it printed. */
export async function wpEval(php: string): Promise<string> {
  const reply = await rest('POST', '/wpu-dev/v1/eval', {
    as: adminLogin,
    body: { php },
  })
  expect(reply.status, `eval: ${reply.text.slice(0, 2000)}`).toBe(200)
  return String(reply.body.output).trim()
}

/** Runs PHP inside WordPress and parses the JSON it printed on its last line. */
export async function wpEvalJson(php: string): Promise<Json> {
  const lines = (await wpEval(php)).split('\n')
  return JSON.parse(lines[lines.length - 1] ?? 'null')
}

export interface CookieLogin {
  /** the `Cookie` header value */
  cookie: string
  /** a valid `X-WP-Nonce` for the `wp_rest` action */
  nonce: string
  /** ends the session the cookies belong to */
  logout(): Promise<void>
}

function phpString(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

/**
 * A browser-style login for `login` (a user login, or `administrator` for the first
 * administrator): auth cookies and a REST nonce made inside WordPress, so a test can call
 * wp-admin pages and the REST API as a logged-in browser does.
 */
export async function cookieLogin(login: string): Promise<CookieLogin> {
  const userLookup =
    login === 'administrator'
      ? "$user = get_users( array( 'role' => 'administrator', 'number' => 1 ) )[0];"
      : `$user = get_user_by( 'login', ${phpString(login)} );`
  const session = (await wpEvalJson(`
    ${userLookup}
    $expiration = time() + HOUR_IN_SECONDS;
    $token      = WP_Session_Tokens::get_instance( $user->ID )->create( $expiration );
    $logged_in  = wp_generate_auth_cookie( $user->ID, $expiration, 'logged_in', $token );
    $_COOKIE[ LOGGED_IN_COOKIE ] = $logged_in;
    wp_set_current_user( $user->ID );
    echo wp_json_encode( array(
      'user'    => $user->ID,
      'token'   => $token,
      'nonce'   => wp_create_nonce( 'wp_rest' ),
      'cookies' => array(
        AUTH_COOKIE        => wp_generate_auth_cookie( $user->ID, $expiration, 'auth', $token ),
        SECURE_AUTH_COOKIE => wp_generate_auth_cookie( $user->ID, $expiration, 'secure_auth', $token ),
        LOGGED_IN_COOKIE   => $logged_in,
      ),
    ) );
  `)) as {
    user: number
    token: string
    nonce: string
    cookies: Record<string, string>
  }
  return {
    cookie: Object.entries(session.cookies)
      .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
      .join('; '),
    nonce: session.nonce,
    async logout() {
      await wpEval(
        `WP_Session_Tokens::get_instance( ${session.user} )->destroy( ${phpString(session.token)} );`,
      )
    },
  }
}

/** A fresh PNG (RGB, 8 bit), so tests never depend on seeded files they might change. */
export function makePng(width: number, height: number): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0
    for (let x = 0; x < width; x++) {
      const offset = y * (width * 3 + 1) + 1 + x * 3
      raw[offset] = (x * 255) / width
      raw[offset + 1] = (y * 255) / height
      raw[offset + 2] = ((x + y) * 13) % 256
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const typed = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(typed))
    return Buffer.concat([length, typed, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** A multipart body with one file field, as core's `/wp/v2/media` takes it. */
export function fileForm(
  name: string,
  bytes: Buffer,
  mime: string,
  field = 'file',
): FormData {
  const form = new FormData()
  form.append(field, new Blob([new Uint8Array(bytes)], { type: mime }), name)
  return form
}

/** Uploads a file through core's REST API and returns the attachment. */
export async function upload(
  name: string,
  bytes: Buffer,
  mime: string,
  as: Credentials = editorLogin,
): Promise<Json> {
  const reply = await rest('POST', '/wp/v2/media', {
    form: fileForm(name, bytes, mime),
    as,
  })
  if (reply.status !== 201) {
    throw new Error(`upload failed: ${reply.status} ${reply.text}`)
  }
  return reply.body
}

/**
 * Records the attachments and posts a spec file creates; `remove()`, from its `afterAll`,
 * deletes them for good, so later files find the seeded library.
 */
export class Created {
  private readonly media = new Set<number>()
  private readonly posts = new Set<number>()

  async upload(
    name: string,
    bytes: Buffer,
    mime: string,
    as: Credentials = editorLogin,
  ): Promise<Json> {
    const item = await upload(name, bytes, mime, as)
    this.media.add(item.id)
    return item
  }

  /** `rest()`, recording what a POST to core's media or posts route creates. */
  async rest(
    method: string,
    path: string,
    options?: RestOptions,
  ): Promise<Reply> {
    const reply = await rest(method, path, options)
    if (method === 'POST' && reply.status === 201) {
      if (path.startsWith('/wp/v2/media')) {
        this.media.add(reply.body.id)
      } else if (path.startsWith('/wp/v2/posts')) {
        this.posts.add(reply.body.id)
      }
    }
    return reply
  }

  async remove(): Promise<void> {
    const routes = [
      ...[...this.posts].map((id) => `/wp/v2/posts/${id}?force=true`),
      ...[...this.media].map((id) => `/wp/v2/media/${id}?force=true`),
    ]
    this.posts.clear()
    this.media.clear()
    for (const route of routes) {
      const reply = await rest('DELETE', route, { as: adminLogin })
      // Gone already: a test deleted it itself.
      expect([200, 404, 410], `${route}: ${reply.text}`).toContain(reply.status)
    }
  }
}
