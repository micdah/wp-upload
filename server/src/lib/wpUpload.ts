import axios from 'axios'

export interface WpError {
  status: number
  code: string
  message: string
}

export function isWpError(e: unknown): e is WpError {
  return (
    typeof e === 'object' &&
    e !== null &&
    'status' in e &&
    'code' in e &&
    'message' in e
  )
}

// Approximates WordPress's sanitize_title_with_dashes() closely enough to
// find likely name collisions - it doesn't need to be byte-for-byte
// identical, since a missed match just means no warning is shown (see #28).
//
// Two things WP does that are easy to get wrong here (and did, in an earlier
// version of this function - it silently broke the duplicate check for any
// filename with an underscore, e.g. camera defaults like "IMG_1234.jpg"):
// underscores are kept as-is, not folded into a dash, and punctuation
// outside [a-z0-9 _-] is deleted outright rather than replaced with a dash
// (so "photo(1).jpg" becomes "photo1", not "photo-1").
export function filenameToSlug(filename: string): string {
  const base = filename.replace(/\.[^./]+$/, '')
  return base
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\./g, '-')
    .replace(/[^a-z0-9 _-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
}

// The quoted `filename` parameter of a multipart part header. The name is
// sent as raw UTF-8, which PHP passes through as-is - unlike a percent-encoded
// value, which PHP doesn't decode and WordPress's sanitize_file_name() then
// turns into e.g. "my20photo.jpg". PHP also ignores RFC 5987 `filename*=`.
//
// Removes what can't travel safely inside the quotes: `\` and `/` (PHP keeps
// only what follows the last one, as a basename), control characters (CR/LF
// would break the header), and `"` (PHP would accept it escaped as `\"`, but
// proxies and WAFs in front of WordPress may not). sanitize_file_name()
// deletes all of these anyway, so the stored filename is unaffected; only
// WordPress's default title (the filename minus its extension) loses them.
export function multipartFilename(name: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
  const cleaned = name.replace(/["\\/\x00-\x1f\x7f]/g, '').trim()
  const extension = /\.[^.]+$/.exec(cleaned)?.[0] ?? ''
  if (cleaned === '' || cleaned === extension) return `upload${extension}`
  return cleaned
}

export function normaliseWpError(err: unknown): WpError {
  if (axios.isAxiosError(err)) {
    if (err.code === 'ECONNABORTED') {
      return {
        status: 504,
        code: 'wp_timeout',
        message:
          'WordPress did not respond in time. The upload was aborted so it would not block others.',
      }
    }

    if (err.response) {
      const { status, data, headers } = err.response
      // Requests to WordPress don't follow redirects (maxRedirects: 0), so a
      // redirect means WP_URL doesn't point at where the site actually
      // lives - e.g. http:// for an https:// site.
      if (status >= 300 && status < 400) {
        const location = headers?.location
        return {
          status: 502,
          code: 'wp_redirect',
          message:
            `WordPress redirected the request (HTTP ${status}` +
            (location ? ` to ${location}` : '') +
            '). Set WP_URL to the address WordPress redirects to.',
        }
      }
      // WordPress normally returns JSON like { code, message }, but a WAF,
      // maintenance mode, or a PHP fatal can return an HTML page instead.
      if (data && typeof data === 'object' && data.message) {
        return { status, code: data.code || 'wp_error', message: data.message }
      }
      return {
        status,
        code: 'wp_unexpected_response',
        message:
          `WordPress returned an unexpected response (HTTP ${status}). ` +
          'This can happen if the host has a size limit, WAF rule, or maintenance mode enabled.',
      }
    }

    return {
      status: 502,
      code: 'wp_unreachable',
      message: `Could not reach WordPress (${err.code || err.message}).`,
    }
  }

  const message = err instanceof Error ? err.message : String(err)
  return {
    status: 502,
    code: 'wp_unreachable',
    message: `Could not reach WordPress (${message}).`,
  }
}
