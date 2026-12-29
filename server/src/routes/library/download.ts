import dns, { type LookupAddress } from 'node:dns'
import http, { validateHeaderValue } from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import type { Readable } from 'node:stream'
import axios, { type AxiosResponse } from 'axios'
import { downloadItem } from '../../../../shared/routes/library.ts'
import { env, type TrustedHost } from '../../config/env.ts'
import { LibraryError, MESSAGES, notFound } from '../../lib/library/errors.ts'
import {
  contentDisposition,
  downloadSource,
} from '../../lib/library/normalise/download.ts'
import { fetchMedia } from '../../lib/library/normalise/items.ts'
import { createRouter, streamAnswer } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'

// GET items/:id/download: streams an item's file
// through the server, so the browser saves it under its real name (`<a
// download>` is ignored cross-origin). Never cached, never compressed.

export const downloadRouter = createRouter()

/**
 * The client for the files themselves. Separate from `wpAxios` on purpose:
 * the files are public URLs (often on a CDN), and the Application Password
 * must never travel to another host.
 *
 * - No keep-alive: every hop opens a new connection, so the address check
 *   in `lookup` runs for each one (a pooled socket skips the lookup).
 *   follow-redirects picks the agent per hop, so http to https gets the
 *   https one.
 * - No proxy: HTTP(S)_PROXY is ignored, because a proxy would stand in for
 *   the target's address and hide it from the checks below.
 */
export const fileAxios = axios.create({
  httpAgent: new http.Agent({ keepAlive: false }),
  httpsAgent: new https.Agent({ keepAlive: false }),
  proxy: false,
})

/** Redirects a file URL may take (a CDN, http → https). */
export const MAX_FILE_REDIRECTS = 3

/**
 * Loopback, private, link-local, shared, benchmarking, special-purpose,
 * unspecified and multicast ranges, and the IPv6 forms that embed IPv4
 * addresses (IPv4-compatible, NAT64, 6to4).
 */
const NON_PUBLIC = new BlockList()
NON_PUBLIC.addSubnet('0.0.0.0', 8, 'ipv4')
NON_PUBLIC.addSubnet('10.0.0.0', 8, 'ipv4')
NON_PUBLIC.addSubnet('100.64.0.0', 10, 'ipv4')
NON_PUBLIC.addSubnet('127.0.0.0', 8, 'ipv4')
NON_PUBLIC.addSubnet('169.254.0.0', 16, 'ipv4')
NON_PUBLIC.addSubnet('172.16.0.0', 12, 'ipv4')
NON_PUBLIC.addSubnet('192.0.0.0', 24, 'ipv4')
NON_PUBLIC.addSubnet('192.168.0.0', 16, 'ipv4')
NON_PUBLIC.addSubnet('198.18.0.0', 15, 'ipv4')
NON_PUBLIC.addSubnet('224.0.0.0', 3, 'ipv4')
NON_PUBLIC.addSubnet('::', 96, 'ipv6')
NON_PUBLIC.addSubnet('64:ff9b::', 96, 'ipv6')
NON_PUBLIC.addSubnet('2002::', 16, 'ipv6')
NON_PUBLIC.addSubnet('fc00::', 7, 'ipv6')
NON_PUBLIC.addSubnet('fe80::', 10, 'ipv6')
NON_PUBLIC.addSubnet('fec0::', 10, 'ipv6')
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

function portOf(port: string | number | null | undefined, protocol?: string) {
  if (port !== undefined && port !== null && port !== '') return Number(port)
  return protocol === 'https:' ? 443 : 80
}

/**
 * The hosts a download may reach on a private address: WordPress's own (the
 * configured WP_URL, on its port) and DOWNLOAD_PRIVATE_HOSTS.
 */
export function trustedFileHosts(): TrustedHost[] {
  const wp = new URL(env.wpUrl)
  return [
    { hostname: bareHost(wp.hostname), port: portOf(wp.port, wp.protocol) },
    ...env.downloadPrivateHosts,
  ]
}

function isTrusted(
  trusted: readonly TrustedHost[],
  hostname: string,
  port: number,
): boolean {
  return trusted.some(
    (entry) =>
      entry.hostname === hostname &&
      (entry.port === null ? port === 80 || port === 443 : entry.port === port),
  )
}

function privateTarget(): Error {
  return new Error('Refusing to fetch a file from a private network address.')
}

/**
 * Keeps every hop of a download, the first included, off the server's own
 * network unless the operator trusts that host and port. `check` runs before
 * each hop and refuses IP addresses there (Node doesn't look them up);
 * `lookup` checks what a name resolves to as the connection is made, so the
 * address checked is the address used.
 */
export function fileTargetGuard(trusted: readonly TrustedHost[]) {
  let current = { hostname: '', trusted: false }
  return {
    check(hostname: string, port: number): void {
      const host = bareHost(hostname)
      current = { hostname: host, trusted: isTrusted(trusted, host, port) }
      if (!current.trusted && isIP(host) !== 0 && !isPublicAddress(host)) {
        throw privateTarget()
      }
    },
    async lookup(
      hostname: string,
      options: { family?: number },
    ): Promise<LookupAddress[]> {
      const addresses = await dns.promises.lookup(hostname, {
        family: options.family ?? 0,
        all: true,
      })
      const trustedHere =
        current.trusted && current.hostname === bareHost(hostname)
      if (
        !trustedHere &&
        addresses.some((entry) => !isPublicAddress(entry.address))
      ) {
        throw privateTarget()
      }
      if (addresses.length === 0) throw new Error(`No address for ${hostname}.`)
      return addresses
    },
  }
}

function isHttpUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/** A failed file fetch: WordPress couldn't serve it. */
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

/** Fetches a file as a stream, checking every hop's host first. */
async function fetchFile(
  url: string,
  signal: AbortSignal,
): Promise<AxiosResponse<Readable>> {
  const guard = fileTargetGuard(trustedFileHosts())
  const first = new URL(url)
  try {
    guard.check(first.hostname, portOf(first.port, first.protocol))
    return await fileAxios.get(url, {
      responseType: 'stream',
      maxRedirects: MAX_FILE_REDIRECTS,
      lookup: guard.lookup,
      beforeRedirect: (options: {
        protocol?: string
        hostname?: string
        port?: string | number | null
      }) => {
        if (options.protocol !== 'http:' && options.protocol !== 'https:') {
          throw new Error('Refusing a redirect away from http(s).')
        }
        guard.check(
          options.hostname ?? '',
          portOf(options.port, options.protocol),
        )
      },
      // Idle timeout: big files may take long, but must keep moving.
      timeout: env.wpRequestTimeoutMs,
      signal,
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
}

/** The answer's headers; throws for a value Node would refuse to send. */
function downloadHeaders(
  source: { mime: string; filename: string },
  upstream: AxiosResponse['headers'],
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': source.mime || 'application/octet-stream',
    'Content-Disposition': contentDisposition(source.filename),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  }
  const length = upstream['content-length']
  if (length !== undefined && /^[0-9]+$/.test(String(length))) {
    headers['Content-Length'] = String(length)
  }
  const encoding = upstream['content-encoding']
  if (typeof encoding === 'string' && encoding !== 'identity') {
    headers['Content-Encoding'] = encoding
  }
  for (const [name, value] of Object.entries(headers)) {
    validateHeaderValue(name, value)
  }
  return headers
}

addLibraryRoute(downloadRouter, downloadItem, async (c) => {
  const { id } = c.req.valid('param')
  const { variant = 'file' } = c.req.valid('query')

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

  // The request's signal stops the fetch when the browser goes away.
  const upstream = await fetchFile(source.url, c.req.raw.signal)
  let headers: Record<string, string>
  try {
    headers = downloadHeaders(source, upstream.headers)
  } catch (err) {
    destroyStream(upstream.data)
    throw new LibraryError(
      502,
      'wp_unexpected_response',
      `WordPress served the file with an invalid header (${err instanceof Error ? err.message : String(err)}).`,
    )
  }
  return streamAnswer(c, upstream.data, headers)
})
