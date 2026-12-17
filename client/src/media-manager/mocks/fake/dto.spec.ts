import { describe, expect, it } from 'vitest'
import { type MediaUrls, renditionUrl } from './dto'
import { generateDataset } from './generate'
import { sampleDataset } from './seed'
import type { FakeItem } from './types'

const MEDIA_BASE = 'https://example.com/mock-media/'

const PICSUM: MediaUrls = {
  mediaBase: MEDIA_BASE,
  images: 'picsum',
  siteUrl: 'https://example.com/',
}

const SIZE = { width: 300, height: 200 }

function sampleItem(predicate: (item: FakeItem) => boolean): FakeItem {
  const item = sampleDataset({ withTrash: false }).items.find(predicate)
  if (!item) throw new Error('no such sample item')
  return item
}

describe('rendition URLs with real photos (mock-images=picsum)', () => {
  it('uses the picsum photo of a sample image', () => {
    const image = sampleItem((item) => item.id === 1084)
    expect(renditionUrl(PICSUM, image, SIZE)).toBe(
      'https://picsum.photos/id/525/300/200',
    )
  })

  it('uses picsum for a video poster with its own picsum id', () => {
    const video = sampleItem(
      (item) => item.kind === 'video' && item.width > 0 && item.picsum,
    )
    expect(renditionUrl(PICSUM, video, SIZE, '-poster')).toMatch(
      /^https:\/\/picsum\.photos\/id\/\d+\/300\/200$/,
    )
  })

  it('keeps the local placeholder for a sample PDF picsum has no photo for', () => {
    const pdf = sampleItem((item) => item.id === 1089)
    expect(pdf.mime).toBe('application/pdf')
    expect(renditionUrl(PICSUM, pdf, SIZE, '-pdf')).toBe(
      `${MEDIA_BASE}1089/300x200/annual-report-2025-pdf-300x200.jpg`,
    )
  })

  it('keeps picsum seed photos for every kind in a generated library', () => {
    const items = generateDataset({ items: 200 }).items
    const document = items.find((item) => item.kind === 'document')
    expect(document).toBeDefined()
    expect(renditionUrl(PICSUM, document as FakeItem, SIZE)).toMatch(
      /^https:\/\/picsum\.photos\/seed\/\d+\/300\/200$/,
    )
  })
})
