import { describe, expect, it } from 'vitest'
import { uploadConfig } from '../../../../../shared/fixtures/bootstrap'
import {
  destinationOf,
  formatSize,
  kindOf,
  limitsHint,
  rejectionForResponse,
  rejectionOf,
} from './files'

function file(name: string, size = 10, type = ''): File {
  const sized = new File([new Uint8Array(size)], name, { type })
  return sized
}

describe('files before they are queued', () => {
  it('takes the kind WordPress will give from the site’s MIME list', () => {
    expect(kindOf(file('a.JPG'), uploadConfig)).toBe('image')
    expect(kindOf(file('clip.mp4'), uploadConfig)).toBe('video')
    expect(kindOf(file('song.m4a'), uploadConfig)).toBe('audio')
    expect(kindOf(file('doc.pdf'), uploadConfig)).toBe('document')
    expect(kindOf(file('all.zip'), uploadConfig)).toBe('archive')
    expect(kindOf(file('logo.svg', 10, 'image/svg+xml'), null)).toBe('svg')
    expect(kindOf(file('x.bin'), null)).toBe('other')
  })

  it('rejects a type outside site.upload.mimes and a size over maxBytes', () => {
    expect(rejectionOf(file('setup.exe'), uploadConfig)?.message).toBe(
      '.exe files aren’t allowed on this site',
    )
    expect(rejectionOf(file('README'), uploadConfig)?.message).toBe(
      'Files without an extension aren’t allowed on this site',
    )
    const config = { ...uploadConfig, maxBytes: 100 }
    expect(rejectionOf(file('big.jpg', 101), config)?.message).toBe(
      'Larger than the site’s 100 B limit',
    )
    expect(rejectionOf(file('ok.jpg', 100), config)).toBeNull()
    expect(rejectionOf(file('setup.exe'), null)).toBeNull()
  })

  it('reads the server’s 413 and 415 the same way', () => {
    expect(
      rejectionForResponse({ status: 413 }, file('a.jpg'), uploadConfig)
        ?.message,
    ).toBe('Larger than the site’s 64 MB limit')
    expect(
      rejectionForResponse({ status: 415 }, file('a.tiff'), uploadConfig)
        ?.message,
    ).toBe('.tiff files aren’t allowed on this site')
    expect(
      rejectionForResponse({ status: 500 }, file('a.jpg'), uploadConfig),
    ).toBeNull()
  })

  it('states sizes as WordPress states its limit', () => {
    expect(formatSize(67_108_864)).toBe('64 MB')
    expect(formatSize(1.5 * 1024 * 1024)).toBe('1.5 MB')
    expect(formatSize(2048)).toBe('2 KB')
    expect(limitsHint(uploadConfig)).toBe(
      'jpg, png, gif, webp, avif, heic, mp4, webm and more · up to 64 MB each',
    )
  })

  it('uploads into the open FileBird folder, else Uncategorized', () => {
    expect(destinationOf(7, true)).toBe(7)
    expect(destinationOf('all', true)).toBe(0)
    expect(destinationOf(0, true)).toBe(0)
    expect(destinationOf('trash', true)).toBe(0)
    expect(destinationOf(7, false)).toBe(0)
  })
})
