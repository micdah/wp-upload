// Small formatting helpers of the editor's texts.

const UNITS = ['KB', 'MB', 'GB'] as const

/** "840 B", "312 KB", "4.2 MB" (1000-based, like WordPress and Finder). */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) {
    return `${bytes} B`
  }
  let value = bytes
  let unit: string = UNITS[0]
  for (const candidate of UNITS) {
    value /= 1000
    unit = candidate
    if (value < 1000) {
      break
    }
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${unit}`
}

const SUBTYPES: Record<string, string> = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/gif': 'GIF',
  'image/webp': 'WebP',
  'image/avif': 'AVIF',
  'image/svg+xml': 'SVG',
  'application/pdf': 'PDF',
  'video/mp4': 'MP4',
  'video/webm': 'WebM',
  'audio/mpeg': 'MP3',
  'application/zip': 'ZIP',
}

/** "JPEG" for image/jpeg; the subtype in capitals otherwise. */
export function subtypeOf(mime: string): string {
  return (
    SUBTYPES[mime] ??
    (mime.split('/')[1] ?? mime).replace(/^x-/, '').toUpperCase()
  )
}
