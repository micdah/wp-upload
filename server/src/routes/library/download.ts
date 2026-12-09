import dns, { type LookupAddress } from 'node:dns'
import { BlockList, isIP } from 'node:net'
import { pipeline } from 'node:stream'
import axios, { type AxiosResponse } from 'axios'
import { Router } from 'express'
import {
  DOWNLOAD_VARIANTS,
  type DownloadVariant,
} from '../../../../shared/library-api.ts'
import { env } from '../../config/env.ts'
import {
  asyncRoute,
  invalidRequest,
  LibraryError,
  MESSAGES,
  notFound,
  pathId,
  queryParams,
} from '../../lib/library/errors.ts'
import {
  contentDisposition,
  downloadSource,
} from '../../lib/library/normalise/download.ts'
import { fetchMedia } from '../../lib/library/normalise/items.ts'

// GET items/:id/download (server-api.md §7.16): streams an item's file
// through the server, so the browser saves it under its real name (`<a
// download>` is ignored cross-origin). Never cached, never compressed.

export const downloadRouter = Router()

/**
 * The client for the files themselves. Separate from `wpAxios` on purpose:
 * the files are public URLs (often on a CDN), and the Application Password
 * must never travel to another host.
 */
export const fileAxios = axios.create()

/** Redirects a file URL may take (a CDN, http → https). */
export const MAX_FILE_REDIRECTS = 3

/** Loopback, private, link-local, shared, unspecified and multicast ranges. */
const NON_PUBLIC = new BlockList()
NON_PUBLIC.addSubnet('0.0.0.0', 8, 'ipv4')
NON_PUBLIC.addSubnet('10.0.0.0', 8, 'ipv4')
NON_PUBLIC.addSubnet('100.64.0.0', 10, 'ipv4')
NON_PUBLIC.addSubnet('127.0.0.0', 8, 'ipv4')
NON_PUBLIC.addSubnet('169.254.0.0', 16, 'ipv4')
NON_PUBLIC.addSubnet('172.16.0.0', 12, 'ipv4')
NON_PUBLIC.addSubnet('192.168.0.0', 16, 'ipv4')
NON_PUBLIC.addSubnet('224.0.0.0', 3, 'ipv4')
NON_PUBLIC.addAddress('::', 'ipv6')
NON_PUBLIC.addAddress('::1', 'ipv6')
NON_PUBLIC.addSubnet('fc00::', 7, 'ipv6')
NON_PUBLIC.addSubnet('fe80::', 10, 'ipv6')
NON_PUBLIC.addSubnet('ff00::', 8, 'ipv6')

/** Whether an IP address is a public one (IPv4-mapped IPv6 included). */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 0) return false
  return !NON_PUBLIC.check(address, family === 6 ? 'ipv6' : 'ipv4')
}

function bareHost(hostname: string): string {
  return hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()
}

function privateRedirect(): Error {
  return new Error('Refusing a redirect to a private network address.')
}

/**
 * The host WordPress reported may be anywhere (WordPress often sits on a
 * private network), but a redirect to another host must reach public
 * addresses only, so a file URL can't bounce the server into its own
 * network. Names are checked when they resolve, on every connection, so the
 * address checked is the address used; IP addresses in redirects are
 * checked before they are followed.
 *
 * An outbound proxy (HTTP_PROXY) is looked up here too, so one on a private
 * address would be refused.
 */
export function fileLookup(reportedHost: string) {
  const reported = bareHost(reportedHost)
  return async function lookup(
    hostname: string,
    options: { family?: number },
  ): Promise<LookupAddress> {
    const addresses = await dns.promises.lookup(hostname, {
      family: options.family ?? 0,
      all: true,
    })
    const leavesReportedHost = bareHost(hostname) !== reported
    if (
      leavesReportedHost &&
      addresses.some((entry) => !isPublicAddress(entry.address))
    ) {
      throw privateRedirect()
    }
    const [first] = addresses
    if (!first) throw new Error(`No address for ${hostname}.`)
    return first
  }
}

/** Refuses a redirect to another host given as a non-public IP address. */
export function checkRedirectHost(reportedHost: string, hostname: string) {
  const host = bareHost(hostname)
  if (host === bareHost(reportedHost) || isIP(host) === 0) return
  if (!isPublicAddress(host)) throw privateRedirect()
}

function isHttpUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/** A failed file fetch: WordPress couldn't serve it (§7.16's errors). */
function fileFetchError(err: unknown): LibraryError {
  if (axios.isAxiosError(err)) {
    if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
      return new LibraryError(504, 'wp_timeout', MESSAGES.timeout)
    }
    if (err.response) {
      return new LibraryError(
        502,
        'wp_unreachable',
        `WordPress could not serve the file (HTTP ${err.response.status}).`,
        { upstreamStatus: err.response.status },
      )
    }
    return new LibraryError(
      502,
      'wp_unreachable',
      `Could not fetch the file from WordPress (${err.code || err.message}).`,
    )
  }
  if (err instanceof LibraryError) return err
  return new LibraryError(
    502,
    'wp_unreachable',
    'Could not fetch the file from WordPress.',
  )
}

/** Closes a stream (and its socket), if `stream` is one. */
function destroyStream(stream: unknown): void {
  const destroy = (stream as { destroy?: unknown } | null)?.destroy
  if (typeof destroy === 'function') destroy.call(stream)
}

/** Closes the body stream of a failed file fetch, if it has one. */
function destroyResponseStream(err: unknown): void {
  if (axios.isAxiosError(err)) destroyStream(err.response?.data)
}

downloadRouter.get(
  '/items/:id/download',
  asyncRoute(async (req, res) => {
    const id = pathId(req)
    const raw = queryParams(req, ['variant'])
    const variant = (raw.variant ?? 'file') as DownloadVariant
    if (!DOWNLOAD_VARIANTS.includes(variant)) {
      throw invalidRequest('variant', 'variant must be file or original.')
    }

    const [media] = await fetchMedia([id], 'tile')
    if (!media || media.id !== id) throw notFound()
    const source = downloadSource(media, variant)
    if (!isHttpUrl(source.url)) {
      throw new LibraryError(
        502,
        'wp_unexpected_response',
        'WordPress reported a file URL that is not http(s).',
      )
    }

    // Stop fetching when the browser goes away.
    const controller = new AbortController()
    res.on('close', () => controller.abort())

    const reportedHost = new URL(source.url).hostname
    let upstream: AxiosResponse<NodeJS.ReadableStream>
    try {
      upstream = await fileAxios.get(source.url, {
        responseType: 'stream',
        maxRedirects: MAX_FILE_REDIRECTS,
        lookup: fileLookup(reportedHost),
        beforeRedirect: (options: { protocol?: string; hostname?: string }) => {
          if (options.protocol !== 'http:' && options.protocol !== 'https:') {
            throw new Error('Refusing a redirect away from http(s).')
          }
          checkRedirectHost(reportedHost, options.hostname ?? '')
        },
        // Idle timeout: big files may take long, but must keep moving.
        timeout: env.wpRequestTimeoutMs,
        signal: controller.signal,
        // Bytes as they are: a server that compresses anyway gets its
        // Content-Encoding passed on with them.
        headers: { 'Accept-Encoding': 'identity' },
        decompress: false,
      })
    } catch (err) {
      // An error answer arrives as a stream too: close it, or its socket
      // stays open until the server times it out.
      destroyResponseStream(err)
      throw fileFetchError(err)
    }

    const headers: Record<string, string> = {
      'Content-Type': source.mime || 'application/octet-stream',
    }
    const length = upstream.headers['content-length']
    if (length !== undefined && /^[0-9]+$/.test(String(length))) {
      headers['Content-Length'] = String(length)
    }
    const encoding = upstream.headers['content-encoding']
    if (typeof encoding === 'string' && encoding !== 'identity') {
      headers['Content-Encoding'] = encoding
    }
    headers['Content-Disposition'] = contentDisposition(source.filename)
    headers['Cache-Control'] = 'private, no-store'
    headers['X-Content-Type-Options'] = 'nosniff'
    try {
      for (const [name, value] of Object.entries(headers)) {
        res.setHeader(name, value)
      }
    } catch (err) {
      // A header value Node refuses (e.g. a control character from
      // upstream): nothing was sent yet, so answer an error, without the
      // file's headers, and close the file stream.
      for (const name of Object.keys(headers)) res.removeHeader(name)
      destroyStream(upstream.data)
      throw new LibraryError(
        502,
        'wp_unexpected_response',
        `WordPress served the file with an invalid header (${err instanceof Error ? err.message : String(err)}).`,
      )
    }
    res.status(200)

    pipeline(upstream.data, res, (err) => {
      // Headers are out: all we can do is cut the connection.
      if (err && !res.destroyed) res.destroy(err)
    })
  }),
)
