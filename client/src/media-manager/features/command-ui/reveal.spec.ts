import { describe, expect, it } from 'vitest'
import { DEFAULT_URL_STATE, type UrlState } from '../../core/url/codec'
import { type RevealItem, revealPatch } from './reveal'

const photo: RevealItem = {
  kind: 'image',
  alt: '',
  filesize: 2_400_000,
  width: 3000,
  height: 2000,
  uploadedAt: '2026-03-14T10:00:00+00:00',
  folder: 7,
}

function url(patch: Partial<UrlState> = {}): UrlState {
  return { ...DEFAULT_URL_STATE, ...patch }
}

describe('revealPatch', () => {
  it('changes nothing when the item is in view', () => {
    expect(revealPatch(photo, url({ type: 'video', folder: 3 }), true)).toEqual(
      {},
    )
  })

  it('clears only the filters the item fails, and the search', () => {
    expect(
      revealPatch(
        photo,
        url({
          type: 'video',
          alt: 'missing',
          size: 'gt1',
          orient: 'portrait',
          month: '2026-03',
          q: 'beach',
        }),
        false,
      ),
    ).toEqual({ type: null, orient: null, q: null, month: null })
  })

  it('leaves the folder when the item is in it, and goes to All files otherwise', () => {
    expect(
      revealPatch(photo, url({ folder: 7, type: 'audio' }), false),
    ).toEqual({
      type: null,
    })
    expect(revealPatch(photo, url({ folder: 3 }), false)).toEqual({
      folder: 'all',
    })
    expect(revealPatch(photo, url({ folder: 'trash' }), false)).toEqual({
      folder: 'all',
    })
    expect(
      revealPatch(
        { ...photo, folder: 0 },
        url({ folder: 0, size: 'gt5' }),
        false,
      ),
    ).toEqual({
      size: null,
    })
  })

  it('knows the type, alt, size, orientation and month rules', () => {
    const svg = {
      ...photo,
      kind: 'svg' as const,
      alt: 'Logo',
      filesize: null,
      width: 0,
      height: 0,
    }
    expect(
      revealPatch(
        svg,
        url({ type: 'image', alt: 'missing', size: 'gt1', orient: 'square' }),
        false,
      ),
    ).toEqual({ alt: null, size: null, orient: null })
    const pdf = { ...photo, kind: 'other' as const }
    expect(
      revealPatch(pdf, url({ type: 'document', month: '2026-04' }), false),
    ).toEqual({
      month: null,
    })
    const square = { ...photo, width: 1000, height: 1050 }
    expect(
      revealPatch(square, url({ orient: 'square', folder: 7, q: 'x' }), false),
    ).toEqual({
      q: null,
    })
  })

  it('clears a month whenever the item is hidden (UTC vs the site’s zone)', () => {
    expect(
      revealPatch(photo, url({ folder: 7, month: '2026-03' }), false),
    ).toEqual({ month: null })
  })

  it('changes nothing it can’t explain while the view is still loading', () => {
    expect(revealPatch(photo, url({ folder: 7 }), false, false)).toEqual({})
    expect(revealPatch(photo, url({ folder: 3 }), false, false)).toEqual({
      folder: 'all',
    })
  })

  it('clears every filter when none of them explains why it is hidden', () => {
    expect(revealPatch(photo, url({ folder: 7 }), false)).toEqual({
      folder: 'all',
      q: null,
      type: null,
      alt: null,
      size: null,
      orient: null,
      month: null,
    })
  })
})
