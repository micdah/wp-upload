import { env } from '../config/env.ts'
import { isWpError } from './wpUpload.ts'

// Caps how many uploads are proxying to WordPress at once, regardless of
// how many jobs the client(s) hand over - protects the WP site from a
// runaway client or multiple browser tabs each running their own limit.
let activeUploads = 0
const waiting: Array<() => void> = []

export function acquireSlot(): Promise<void> {
  if (activeUploads < env.uploadConcurrency) {
    activeUploads++
    return Promise.resolve()
  }
  return new Promise((resolve) => waiting.push(resolve))
}

export function releaseSlot(): void {
  const next = waiting.shift()
  if (next) next()
  else activeUploads--
}

/** Slots held right now; specs check that every job gives its slot back. */
export function getActiveUploadCount(): number {
  return activeUploads
}

export type FolderAssignment =
  | { id: number; assigned: true }
  | { id: number; assigned: false; message: string }

/**
 * How a new media item gets into a folder: resolves once it is filed, throws
 * (ideally a `{status, code, message}` error) when it couldn't be.
 */
export type FileInto = (mediaId: number, folderId: number) => Promise<void>

// The media item already exists at this point, so a filing failure must not
// turn into an upload error (retrying would just create a duplicate) - it's
// reported alongside the result instead.
export async function fileIntoFolder(
  mediaId: number,
  folderId: number,
  fileInto: FileInto,
): Promise<FolderAssignment> {
  try {
    await fileInto(mediaId, folderId)
    return { id: folderId, assigned: true }
  } catch (folderError) {
    const message = isWpError(folderError)
      ? folderError.message
      : 'Could not file the upload into the FileBird folder.'
    console.error(
      `Uploaded media ${mediaId} but could not file it into FileBird folder ${folderId}: ${message}`,
    )
    return { id: folderId, assigned: false, message }
  }
}
