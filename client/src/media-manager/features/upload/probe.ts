// Reads an image's real size from its object URL, so its pending tile
// reserves the right box and the grid doesn't jump (system.md §1). The tile
// must appear at once, so callers wait at most PROBE_WAIT_MS for it.

export const PROBE_WAIT_MS = 200

export interface Box {
  width: number
  height: number
}

/** The picture's size as the browser shows it (EXIF rotation applied), or null. */
export function probeImage(url: string): Promise<Box | null> {
  return new Promise((resolve) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () =>
      resolve(
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? { width: image.naturalWidth, height: image.naturalHeight }
          : null,
      )
    image.onerror = () => resolve(null)
    image.src = url
  })
}

/** The probe's answer if it comes within `ms`, else undefined (it may still come). */
export function within<T>(
  promise: Promise<T>,
  ms: number,
): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms)
    void promise.then((value) => {
      clearTimeout(timer)
      resolve(value)
    })
  })
}
