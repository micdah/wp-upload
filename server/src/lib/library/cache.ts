import crypto from 'node:crypto'
import type { RouteConfig } from '@hono/zod-openapi'
import type { Context } from 'hono'
import {
  type IndexStatus,
  LIBRARY_REV_HEADER,
} from '../../../../shared/library-api.ts'
import type { PluginInfo } from '../../../../shared/plugin-api.ts'
import type { ResponseBody } from '../../../../shared/routes/types.ts'
import {
  type CallOptions,
  pluginClient,
  setRevObserver,
} from './pluginClient.ts'

// Revision tracking and caching for /api/library/* (`docs/server-api.md`,
// "Revision, caching and compression"): the server's `currentRev`, a rev-keyed
// LRU with single-flight, and the HTTP caching headers (ETag/304,
// X-Library-Rev, Cache-Control).

// ---------------------------------------------------------------------------
// The library revision
// ---------------------------------------------------------------------------

/** `currentRev` is refreshed from the plugin's `GET /rev` at most this often. */
export const REV_REFRESH_MS = 2000

interface KnownRev {
  rev: string
  /** from the last `/rev` poll; null until one succeeded */
  index: IndexStatus | null
  /** when `/rev` was last polled (0: only seen in other responses) */
  polledAt: number
}

let known: KnownRev | null = null

/**
 * Write counters a poll compares before and after itself, because its answer
 * may predate a write that finished while it was in flight:
 * - `responses`: revs reported by plugin responses (noteRev 'response');
 * - `expiries`: expireRevPoll() calls (core REST writes, which report no rev).
 */
const writes = { responses: 0, expiries: 0 }

/** What a poll saw of `writes` when it started. */
export interface PollStart {
  responses: number
  expiries: number
}

interface RevPoll {
  promise: Promise<KnownRev>
  /** `writes.expiries` when the poll started: later callers don't join it */
  expiries: number
}

let revInFlight: RevPoll | null = null

function isNewer(candidate: string, than: string): boolean {
  try {
    return BigInt(candidate) > BigInt(than)
  } catch {
    return candidate !== than
  }
}

/**
 * Called for every rev the plugin reports. A poll of `/rev` is
 * authoritative, so the rev may even go down (a restored database), unless a
 * write was seen after the poll started (`startedAt`): its answer may then
 * predate that write, so it only moves the rev forward. A poll that started
 * before an expireRevPoll() also leaves the next poll due. Any other
 * response only ever moves the rev forward.
 */
export function noteRev(
  rev: string,
  source: 'poll' | 'response',
  index?: IndexStatus,
  startedAt: PollStart = { ...writes },
): void {
  if (source === 'poll') {
    const raced = startedAt.responses !== writes.responses
    const expired = startedAt.expiries !== writes.expiries
    const lower = known !== null && !isNewer(rev, known.rev)
    known = {
      rev: (raced || expired) && lower && known ? known.rev : rev,
      index: index ?? known?.index ?? null,
      polledAt: expired ? (known?.polledAt ?? 0) : Date.now(),
    }
    return
  }
  writes.responses++
  if (!known) {
    known = { rev, index: null, polledAt: 0 }
  } else if (isNewer(rev, known.rev)) {
    known = { ...known, rev }
  }
}

/**
 * Makes the next currentRev() poll `/rev` instead of trusting the last poll
 * (and keeps a poll already in flight from counting as fresh). Call after
 * every successful write through WordPress core REST, whose answers carry no
 * library rev, so cached reads see the write at once rather than up to
 * REV_REFRESH_MS later.
 */
export function expireRevPoll(): void {
  writes.expiries++
  if (known) known = { ...known, polledAt: 0 }
}

// Polls report their answer themselves (currentRevState), with the state
// they started from; the observer only follows other responses.
function observeRev(rev: string, source: 'poll' | 'response'): void {
  if (source === 'response') noteRev(rev, 'response')
}

setRevObserver(observeRev)

/**
 * The current rev and index state, polling the plugin's `/rev` when the last
 * poll is older than REV_REFRESH_MS. Concurrent callers share one poll,
 * except one that started before the last expireRevPoll(). Throws the
 * upstream error when the poll fails.
 */
export async function currentRevState(
  options: CallOptions = {},
): Promise<{ rev: string; index: IndexStatus | null }> {
  if (known && Date.now() - known.polledAt < REV_REFRESH_MS) {
    return { rev: known.rev, index: known.index }
  }
  if (!revInFlight || revInFlight.expiries !== writes.expiries) {
    const startedAt: PollStart = { ...writes }
    const poll: RevPoll = {
      expiries: startedAt.expiries,
      promise: pluginClient
        .rev(options)
        .then((answer) => {
          noteRev(answer.rev, 'poll', answer.index, startedAt)
          return known as KnownRev
        })
        .finally(() => {
          if (revInFlight === poll) revInFlight = null
        }),
    }
    revInFlight = poll
  }
  const state = await revInFlight.promise
  return { rev: state.rev, index: state.index }
}

/** The current rev (see currentRevState). */
export async function currentRev(options: CallOptions = {}): Promise<string> {
  return (await currentRevState(options)).rev
}

/** The last rev seen, without asking the plugin; null before the first. */
export function lastKnownRev(): string | null {
  return known?.rev ?? null
}

// ---------------------------------------------------------------------------
// The LRU
// ---------------------------------------------------------------------------

export const CACHE_LIMITS = {
  ttlMs: 30_000,
  maxEntries: 200,
  maxBytes: 64 * 1024 * 1024,
} as const

/**
 * One cached answer, kept only serialised: a UTF-8 Buffer (off the V8 heap,
 * so its length is the memory it takes) rather than the parsed value plus a
 * JSON string, which would cost several times the counted bytes.
 */
interface Entry {
  /** the value as UTF-8 JSON, sent as-is */
  body: Buffer
  /** the value's top-level `rev`, when it has one (X-Library-Rev) */
  rev: string | null
  /** what the entry is counted as against maxBytes: body plus key */
  bytes: number
  expiresAt: number
}

/** What cached() answers. */
export interface CachedAnswer<T> {
  /** the value as UTF-8 JSON */
  body: Buffer
  /** the value's top-level `rev`, when it has one */
  rev: string | null
  /** the value itself (parsed from `body` on a cache hit) */
  value: () => T
}

/** Bookkeeping per entry beyond its body (Map slot, key, object), roughly. */
const ENTRY_OVERHEAD_BYTES = 256

function revOf(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  const rev = (value as { rev?: unknown }).rev
  return typeof rev === 'string' ? rev : null
}

const entries = new Map<string, Entry>()
const loading = new Map<string, Promise<Entry>>()
let totalBytes = 0

function evict(key: string): void {
  const entry = entries.get(key)
  if (!entry) return
  entries.delete(key)
  totalBytes -= entry.bytes
}

function store(key: string, entry: Entry): void {
  evict(key)
  // A value bigger than the whole budget is served but never kept.
  if (entry.bytes > CACHE_LIMITS.maxBytes) return
  entries.set(key, entry)
  totalBytes += entry.bytes
  // Map iteration order is insertion order: the first key is the least
  // recently used one, because reads re-insert their entry.
  while (
    entries.size > CACHE_LIMITS.maxEntries ||
    totalBytes > CACHE_LIMITS.maxBytes
  ) {
    const oldest = entries.keys().next().value
    if (oldest === undefined) break
    evict(oldest)
  }
}

function fresh(key: string): Entry | null {
  const entry = entries.get(key)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    evict(key)
    return null
  }
  entries.delete(key)
  entries.set(key, entry)
  return entry
}

/**
 * The cached value for `key`, or the result of `load()`, which is then kept
 * for CACHE_LIMITS.ttlMs. Concurrent misses for one key share one `load()`;
 * failures are never cached. Keys must contain the rev they were read at, so
 * a new rev makes old entries unreachable (they age out).
 */
export async function cached<T>(
  key: string,
  load: () => Promise<T>,
): Promise<CachedAnswer<T>> {
  const hit = fresh(key)
  if (hit) return answerFrom<T>(hit)

  let pending = loading.get(key)
  if (!pending) {
    pending = load()
      .then((value) => {
        const body = Buffer.from(JSON.stringify(value), 'utf8')
        const entry: Entry = {
          body,
          rev: revOf(value),
          bytes:
            body.byteLength + Buffer.byteLength(key) + ENTRY_OVERHEAD_BYTES,
          expiresAt: Date.now() + CACHE_LIMITS.ttlMs,
        }
        store(key, entry)
        return entry
      })
      .finally(() => {
        loading.delete(key)
      })
    loading.set(key, pending)
  }
  return answerFrom<T>(await pending)
}

/**
 * The answer for an entry. The value is parsed from the body on demand, so
 * every caller gets its own copy and nothing but the body stays in memory.
 */
function answerFrom<T>(entry: Entry): CachedAnswer<T> {
  return {
    body: entry.body,
    rev: entry.rev,
    value: () => JSON.parse(entry.body.toString('utf8')) as T,
  }
}

/** Entry count and size, for tests and diagnostics. */
export function cacheStats(): { entries: number; bytes: number } {
  return { entries: entries.size, bytes: totalBytes }
}

// ---------------------------------------------------------------------------
// The plugin's /info (cached per rev, and remembered for the route guards)
// ---------------------------------------------------------------------------

let knownInfo: { info: PluginInfo; at: number } | null = null

/** Remembers the latest `/info` answer (bootstrap and the route guards). */
export function rememberPluginInfo(info: PluginInfo): void {
  knownInfo = { info, at: Date.now() }
}

/** The latest `/info` answer and when it arrived; null before the first. */
export function knownPluginInfo(): { info: PluginInfo; at: number } | null {
  return knownInfo
}

// ---------------------------------------------------------------------------
// HTTP caching
// ---------------------------------------------------------------------------

/** `W/"<rev>-<hash of the normalised query>"`. */
export function etagFor(rev: string, normalisedQuery: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(normalisedQuery)
    .digest('base64url')
    .slice(0, 16)
  return `W/"${rev}-${hash}"`
}

/** Whether the request's If-None-Match names this ETag. */
export function matchesIfNoneMatch(c: Context, etag: string): boolean {
  const header = c.req.header('If-None-Match')
  if (!header) return false
  if (header.trim() === '*') return true
  const wanted = etag.replace(/^W\//, '')
  return header
    .split(',')
    .some((tag) => tag.trim().replace(/^W\//, '') === wanted)
}

/** A JSON answer. The length lets the compression skip small ones. */
function jsonAnswer(
  c: Context,
  body: string | Buffer<ArrayBuffer>,
  status: number,
  headers: Record<string, string>,
): Response {
  return c.newResponse(body, status as 200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(body)),
    ...headers,
  })
}

/** The status of a route's success answer: its first declared one. */
function successStatus(route: RouteConfig): number {
  return Math.min(...Object.keys(route.responses).map(Number))
}

/**
 * Answers `route`, one that is never cached (`no-store`, no ETag), with
 * `X-Library-Rev` when the answer knows a rev.
 */
export function sendNoStore<R extends RouteConfig>(
  c: Context,
  route: R,
  body: ResponseBody<R>,
  { rev }: { rev?: string | null } = {},
): Response {
  return jsonAnswer(c, JSON.stringify(body), successStatus(route), {
    'Cache-Control': 'no-store',
    ...(rev ? { [LIBRARY_REV_HEADER]: rev } : {}),
  })
}

/** The headers of a cached read at this rev and ETag. */
function readHeaders(rev: string, etag: string): Record<string, string> {
  return {
    'Cache-Control': 'private, no-cache',
    ETag: etag,
    [LIBRARY_REV_HEADER]: rev,
  }
}

/**
 * Answers a cached read route (`collection`, `facets`, `folders`, …):
 *
 * 1. reads `currentRev` (at most one `/rev` poll every 2 s);
 * 2. answers 304 when If-None-Match carries the current ETag, without
 *    asking WordPress;
 * 3. otherwise serves the rev-keyed LRU entry, loading it on a miss.
 *
 * `query` must identify the answer of the route exactly (the normalised
 * query). `present` may reorder the cached value for this request.
 */
export async function serveCachedRead<R extends RouteConfig>(
  c: Context,
  route: R,
  query: string,
  load: () => Promise<ResponseBody<R>>,
  { cacheQuery = query, present }: CachedReadOptions<R> = {},
): Promise<Response> {
  const rev = await currentRev()
  const etag = etagFor(rev, `${route.path}?${query}`)
  if (matchesIfNoneMatch(c, etag)) {
    return c.newResponse(null, 304, readHeaders(rev, etag))
  }

  const answer = await cached<ResponseBody<R>>(
    `${route.path}?${cacheQuery}@${rev}`,
    load,
  )
  const body = present
    ? JSON.stringify(present(answer.value()))
    : (answer.body as Buffer<ArrayBuffer>)
  return jsonAnswer(c, body, 200, readHeaders(answer.rev ?? rev, etag))
}

interface CachedReadOptions<R extends RouteConfig> {
  /** the cache key's part when several queries share one entry */
  cacheQuery?: string
  present?: (value: ResponseBody<R>) => ResponseBody<R>
}

/** Clears all module state between tests. */
export function resetCacheForTests(): void {
  known = null
  revInFlight = null
  writes.responses = 0
  writes.expiries = 0
  entries.clear()
  loading.clear()
  totalBytes = 0
  knownInfo = null
  setRevObserver(observeRev)
}
