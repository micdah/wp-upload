import { describe, expect, it } from 'vitest'
import { filenameToSlug, multipartFilename } from './fileNames.ts'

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
