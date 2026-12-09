import { describe, expect, it } from 'vitest'
import { attachmentName, type LinkClick, mockDownloadUrl } from './downloads'

const PAGE = 'https://example.com/wp-upload-mock/?view=library'

function click(href: string, patch: Partial<LinkClick> = {}): LinkClick {
  return {
    href: new URL(href, PAGE).href,
    target: '',
    button: 0,
    modified: false,
    defaultPrevented: false,
    ...patch,
  }
}

describe('mockDownloadUrl', () => {
  it('takes plain clicks on links to backend paths', () => {
    expect(
      mockDownloadUrl(click('api/library/plugin/download'), PAGE)?.href,
    ).toBe('https://example.com/wp-upload-mock/api/library/plugin/download')
    expect(
      mockDownloadUrl(
        click('api/library/items/7/download?variant=original'),
        PAGE,
      )?.search,
    ).toBe('?variant=original')
  })

  it('leaves other links, and clicks that are not plain, to the browser', () => {
    expect(mockDownloadUrl(click('./?view=trash'), PAGE)).toBeNull()
    expect(mockDownloadUrl(click('mock-media/7/full/a.jpg'), PAGE)).toBeNull()
    expect(
      mockDownloadUrl(click('https://elsewhere.example/api/x'), PAGE),
    ).toBeNull()
    const zip = 'api/library/plugin/download'
    expect(mockDownloadUrl(click(zip, { modified: true }), PAGE)).toBeNull()
    expect(mockDownloadUrl(click(zip, { button: 1 }), PAGE)).toBeNull()
    expect(mockDownloadUrl(click(zip, { target: '_blank' }), PAGE)).toBeNull()
    expect(
      mockDownloadUrl(click(zip, { defaultPrevented: true }), PAGE),
    ).toBeNull()
  })
})

describe('attachmentName', () => {
  it('prefers filename*, then filename, then the fallback', () => {
    expect(
      attachmentName(
        `attachment; filename="caf_.jpg"; filename*=UTF-8''caf%C3%A9.jpg`,
        'x',
      ),
    ).toBe('café.jpg')
    expect(
      attachmentName(
        'attachment; filename="wp-upload-companion-1.0.0.zip"',
        'x',
      ),
    ).toBe('wp-upload-companion-1.0.0.zip')
    expect(attachmentName(null, 'download')).toBe('download')
  })
})
