// What happens to a file before it is queued: its kind, whether the site
// takes it (bootstrap's `site.upload`), and the box its pending tile
// reserves.

import type { FolderRef, MediaKind } from '../../../../../shared/constants'
import type { UploadConfig } from '../../../../../shared/schemas'
import type { UploadFailure } from './queue/model'

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

const DOCUMENT_MIMES = /^(application\/(pdf|msword|vnd\.|rtf)|text\/)/
const ARCHIVE_MIMES = /^application\/(zip|x-(7z|rar|tar|gzip)|gzip)/

/** The kind WordPress will give it, from the site's MIME list or the file's own type. */
export function kindOf(file: File, config: UploadConfig | null): MediaKind {
  const extension = extensionOf(file.name)
  const mime =
    config?.mimes.find((entry) => entry.extensions.includes(extension))?.mime ??
    file.type ??
    ''
  return kindOfMime(mime)
}

/** The kind of a MIME type (a server job's file, which this page doesn't have). */
export function kindOfMime(mime: string): MediaKind {
  if (mime === 'image/svg+xml') return 'svg'
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  if (ARCHIVE_MIMES.test(mime)) return 'archive'
  if (DOCUMENT_MIMES.test(mime)) return 'document'
  return 'other'
}

const MB = 1024 * 1024

/** "64 MB", "1.5 GB", "800 KB": sizes as WordPress states its limit (1024-based). */
export function formatSize(bytes: number): string {
  if (bytes >= 1024 * MB) return `${trim(bytes / (1024 * MB))} GB`
  if (bytes >= MB) return `${trim(bytes / MB)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

function trim(value: number): string {
  return value >= 10
    ? String(Math.round(value))
    : String(Number(value.toFixed(1)))
}

/** Why the site won't take this file, or null. */
export function rejectionOf(
  file: File,
  config: UploadConfig | null,
): UploadFailure | null {
  if (!config) return null
  const extension = extensionOf(file.name)
  const allowed = config.mimes.some((entry) =>
    entry.extensions.includes(extension),
  )
  if (!allowed) {
    return typeRejection(extension)
  }
  if (config.maxBytes > 0 && file.size > config.maxBytes) {
    return sizeRejection(config.maxBytes)
  }
  return null
}

export function typeRejection(extension: string): UploadFailure {
  return {
    code: 'type',
    message: extension
      ? `.${extension} files aren’t allowed on this site`
      : 'Files without an extension aren’t allowed on this site',
  }
}

export function sizeRejection(maxBytes: number | null): UploadFailure {
  return {
    code: 'size',
    message: maxBytes
      ? `Larger than the site’s ${formatSize(maxBytes)} limit`
      : 'Larger than the site allows',
  }
}

/**
 * The server's 413 and 415 read like the client's own rejections, so a file
 * the server refused gets no Retry either.
 */
export function rejectionForResponse(
  error: unknown,
  file: File,
  config: UploadConfig | null,
): UploadFailure | null {
  const status = (error as { status?: unknown } | null)?.status
  if (status === 413) return sizeRejection(config?.maxBytes ?? null)
  if (status === 415) return typeRejection(extensionOf(file.name))
  return null
}

/** The hint line under the overlay's title. */
export function limitsHint(config: UploadConfig | null): string {
  if (!config) return ''
  const extensions = config.mimes.map((entry) => entry.extensions[0])
  const types =
    extensions.length > 8
      ? `${extensions.slice(0, 8).join(', ')} and more`
      : extensions.join(', ')
  return config.maxBytes > 0
    ? `${types} · up to ${formatSize(config.maxBytes)} each`
    : types
}

/**
 * A type card's box. The layout shapes documents, audio and archives by
 * kind anyway; a video's card is 16:9 until WordPress reads its size.
 */
export function cardBox(kind: MediaKind): { width: number; height: number } {
  return kind === 'video'
    ? { width: 1920, height: 1080 }
    : { width: 1000, height: 1000 }
}

/** An image's box when its size can't be read in time (3:2). */
export const FALLBACK_IMAGE_BOX = { width: 1500, height: 1000 }

/**
 * Where files added now will go (#38: taken when they are added): the open
 * FileBird folder, else Uncategorized. A drop in the Trash view uploads to
 * Uncategorized.
 */
export function destinationOf(
  folder: FolderRef,
  filebirdActive: boolean,
): number {
  return filebirdActive && typeof folder === 'number' && folder > 0 ? folder : 0
}
