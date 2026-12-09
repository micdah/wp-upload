import { describe, expect, it } from 'vitest'
import {
  filenameToSlug,
  isWpError,
  multipartFilename,
  normaliseWpError,
} from './wpUpload.ts'

describe.concurrent('normaliseWpError', () => {
  it('maps ECONNABORTED to a 504 timeout error', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      code: 'ECONNABORTED',
    })

    expect(result).toEqual({
      status: 504,
      code: 'wp_timeout',
      message: expect.stringContaining('did not respond in time'),
    })
  })

  it('passes through a JSON error body from WordPress', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      response: {
        status: 400,
        data: { code: 'rest_invalid_param', message: 'Bad request' },
      },
    })

    expect(result).toEqual({
      status: 400,
      code: 'rest_invalid_param',
      message: 'Bad request',
    })
  })

  it('falls back to "wp_error" when the JSON body has a message but no code', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      response: { status: 400, data: { message: 'Bad request' } },
    })

    expect(result).toEqual({
      status: 400,
      code: 'wp_error',
      message: 'Bad request',
    })
  })

  it('classifies a non-JSON response body as an unexpected response', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      response: { status: 503, data: '<html>Maintenance</html>' },
    })

    expect(result.status).toBe(503)
    expect(result.code).toBe('wp_unexpected_response')
  })

  it('maps a redirect to a 502 that names the redirect target', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      response: {
        status: 301,
        data: '',
        headers: { location: 'https://example.com/wp-json/wp/v2/media' },
      },
    })

    expect(result).toEqual({
      status: 502,
      code: 'wp_redirect',
      message: expect.stringContaining(
        'https://example.com/wp-json/wp/v2/media',
      ),
    })
    expect(result.message).toContain('WP_URL')
  })

  it('classifies a response-less axios error as unreachable', () => {
    const result = normaliseWpError({
      isAxiosError: true,
      code: 'ECONNREFUSED',
      message: 'connect ECONNREFUSED',
    })

    expect(result).toEqual({
      status: 502,
      code: 'wp_unreachable',
      message: expect.stringContaining('ECONNREFUSED'),
    })
  })

  it('classifies a non-axios Error as unreachable using its message', () => {
    const result = normaliseWpError(new Error('boom'))

    expect(result).toEqual({
      status: 502,
      code: 'wp_unreachable',
      message: expect.stringContaining('boom'),
    })
  })

  it('stringifies a thrown non-Error value', () => {
    const result = normaliseWpError('oops')

    expect(result.message).toContain('oops')
  })
})

describe.concurrent('isWpError', () => {
  it('accepts a well-shaped WpError', () => {
    expect(isWpError({ status: 500, code: 'x', message: 'y' })).toBe(true)
  })

  it.each([
    null,
    undefined,
    'string',
    42,
    {},
    { status: 1 },
    { status: 1, code: 'x' },
  ])('rejects %j', (value) => {
    expect(isWpError(value)).toBe(false)
  })
})

describe.concurrent('multipartFilename', () => {
  it.each([
    ['my photo.jpg', 'my photo.jpg'],
    ['café.jpg', 'café.jpg'],
    ['写真.jpg', '写真.jpg'],
    ['say "hi".jpg', 'say hi.jpg'],
    ['back\\slash.jpg', 'backslash.jpg'],
    ['a/b.jpg', 'ab.jpg'],
    ['line\r\nbreak.jpg', 'linebreak.jpg'],
    ['tab\there.jpg', 'tabhere.jpg'],
    ['"".jpg', 'upload.jpg'],
    ['"/\\', 'upload'],
  ])('%j -> %j', (name, expected) => {
    expect(multipartFilename(name)).toBe(expected)
  })
})

describe.concurrent('filenameToSlug', () => {
  it('strips the extension and lowercases', () => {
    expect(filenameToSlug('Photo.PNG')).toBe('photo')
  })

  it('replaces whitespace with a single dash and deletes other punctuation', () => {
    expect(filenameToSlug('My Summer Trip (2024)!!.jpg')).toBe(
      'my-summer-trip-2024',
    )
  })

  it('deletes punctuation without inserting a dash in its place', () => {
    expect(filenameToSlug('photo(1).jpg')).toBe('photo1')
  })

  it('preserves underscores rather than folding them into a dash - camera default filenames rely on this', () => {
    expect(filenameToSlug('IMG_1234.JPG')).toBe('img_1234')
  })

  it('strips leading/trailing dashes left by punctuation at the edges', () => {
    expect(filenameToSlug('-- weird_name --.jpg')).toBe('weird_name')
  })

  it('strips accents', () => {
    expect(filenameToSlug('café.jpg')).toBe('cafe')
  })

  it('returns an empty string for a filename with no sluggable characters', () => {
    expect(filenameToSlug('.jpg')).toBe('')
  })
})
