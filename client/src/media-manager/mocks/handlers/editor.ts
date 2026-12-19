// MSW handlers for the `editor` feature: fake failures of image
// jobs on top of the core routes (mocks/routes/jobs.ts), so the editor's
// error states can be seen and tested.
//
// A fault is queued for the next image job of a route (or of any), and is
// used up by it:
//
// - `stale`: someone else edits the image, and the job fails with
//   `wpu_stale`;
// - `error`: the job fails with `wp_unreachable` (WordPress didn't respond);
// - `lost`: the job reads `not_found` (a server restart), nothing changes;
// - `lost-applied`: the change happens, then the job reads `not_found`;
// - `applied`: the change happens, but the job fails with
//   `details.applied: true`;
// - `slow`: the change happens, but the job reads `running` for `slowMs`;
// - `url-changed`: the change happens, and `result.urlChanged` is true.
//
// Queue them from a test (`failNextImageJob('stale', 'edit')`), from the page
// (`window.wpuMockEditor.failNext('stale')`, e.g. in Playwright's
// page.evaluate), or by hand with `?mock-editor-fault=stale`,
// which fails every image job of the tab that way.

import { delay, type HttpHandler, http } from 'msw'
import type { ApiError, JobLookup } from '../../../../../shared/library-api'
import { LIMITS } from '../../../../../shared/library-api'
import * as S from '../../../../../shared/library-api.schema'
import { mockContext } from '../context'
import { isoTime } from '../fake/dto'
import type { FakeLibrary } from '../fake/library'
import { sniffDimensions } from '../fake/sniff'
import { readMultipartForm } from '../multipart'
import { json } from '../respond'
import { LIBRARY_PREFIX } from '../routes/define'

export type EditorFault =
  | 'stale'
  | 'error'
  | 'lost'
  | 'lost-applied'
  | 'applied'
  | 'slow'
  | 'url-changed'
export type FaultRoute = 'edit' | 'undo' | 'restore' | 'replace' | 'regenerate'

const FAULTS: readonly EditorFault[] = [
  'stale',
  'error',
  'lost',
  'lost-applied',
  'applied',
  'slow',
  'url-changed',
]

interface Queued {
  fault: EditorFault
  route: FaultRoute | 'any'
}

interface JobFault {
  fault: EditorFault
  itemId: number | null
  startedAt: number
  /** synthetic jobs: what they settle to */
  synthetic: { kind: string; error: ApiError | null; ids: number[] } | null
}

const queue: Queued[] = []
const jobFaults = new Map<string, JobFault>()
let synthetic = 0
/** How long a `slow` job reads `running`. */
let slowMs = 4000
let sticky: EditorFault | null = null
let stickyCleared = false

const STORAGE_KEY = 'wpu-mock-editor-fault'

function readStickyFault(): EditorFault | null {
  if (typeof window === 'undefined') {
    return null
  }
  try {
    const fromUrl = new URLSearchParams(window.location.search).get(
      'mock-editor-fault',
    )
    if (fromUrl !== null) {
      window.sessionStorage.setItem(STORAGE_KEY, fromUrl)
    }
    const value = fromUrl ?? window.sessionStorage.getItem(STORAGE_KEY)
    return FAULTS.includes(value as EditorFault) ? (value as EditorFault) : null
  } catch {
    return null
  }
}

/** Fails the next image job of `route` (default: any) with `fault`. */
export function failNextImageJob(
  fault: EditorFault,
  route: FaultRoute | 'any' = 'any',
): void {
  queue.push({ fault, route })
}

/** How long `slow` jobs stay `running` (ms). */
export function setSlowJobMs(ms: number): void {
  slowMs = ms
}

export function clearEditorFaults(): void {
  queue.length = 0
  jobFaults.clear()
  sticky = null
  stickyCleared = true
  try {
    window.sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // no storage (Node)
  }
  slowMs = 4000
}

function takeFault(route: FaultRoute): EditorFault | null {
  const index = queue.findIndex(
    (entry) => entry.route === route || entry.route === 'any',
  )
  if (index >= 0) {
    const [entry] = queue.splice(index, 1)
    return entry?.fault ?? null
  }
  if (!stickyCleared) {
    sticky ??= readStickyFault()
  }
  return sticky
}

if (typeof window !== 'undefined') {
  ;(window as unknown as { wpuMockEditor: unknown }).wpuMockEditor = {
    failNext: failNextImageJob,
    setSlowMs: setSlowJobMs,
    clear: clearEditorFaults,
  }
}

function idOf(value: string | readonly string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value
  return Number(raw)
}

const KINDS: Record<FaultRoute, string> = {
  edit: 'edit',
  undo: 'edit-undo',
  restore: 'restore',
  replace: 'replace',
  regenerate: 'regenerate',
}

function currentModified(library: FakeLibrary, id: number): string {
  const item = library.item(id)
  return item
    ? new Date(item.modifiedAt).toISOString().replace(/\.\d{3}Z$/, 'Z')
    : ''
}

/** A job that only exists here and settles to a failure (or `not_found`). */
function startSynthetic(
  fault: EditorFault,
  route: FaultRoute,
  itemId: number | null,
  library: FakeLibrary,
  ids: number[],
): Response {
  synthetic += 1
  const id = `fault-${synthetic.toString(16).padStart(4, '0')}`
  if (fault === 'stale' && itemId !== null) {
    // A real conflict: the editor rebases over metadata-only changes.
    library.externalImageEdit(itemId)
  }
  const error: ApiError | null =
    fault === 'stale'
      ? {
          code: 'wpu_stale',
          message:
            'The image changed since you started editing. Reload it and try again.',
          details: {
            modifiedAt: itemId === null ? '' : currentModified(library, itemId),
          },
        }
      : fault === 'error'
        ? {
            code: 'wp_unreachable',
            message: 'Could not reach WordPress (ECONNREFUSED).',
            details: { upstreamStatus: null },
          }
        : null
  jobFaults.set(id, {
    fault,
    itemId,
    startedAt: library.now(),
    synthetic: { kind: KINDS[route], error, ids },
  })
  return json(S.JobAcceptedSchema, { jobId: id }, { status: 202 })
}

/** Reads a replacement upload the way the core route does. */
async function readUpload(request: Request) {
  const form = await readMultipartForm(request, 'editor replace')
  const file = form.get('file')
  if (!(file instanceof File)) {
    return null
  }
  const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer())
  const { width, height } = file.type.startsWith('image/')
    ? sniffDimensions(head)
    : { width: 0, height: 0 }
  return {
    input: {
      name: file.name || 'upload',
      type: file.type || 'application/octet-stream',
      size: file.size,
      blob: file,
      width,
      height,
    },
    expectedModified: String(form.get('expectedModified') ?? ''),
  }
}

/** Starts the real job, so the change happens; the lookup is bent later. */
async function startReal(
  route: FaultRoute,
  itemId: number,
  request: Request,
  library: FakeLibrary,
): Promise<string | null> {
  switch (route) {
    case 'edit':
      return library.startEdit(
        itemId,
        S.EditRequestSchema.parse(await request.json()),
      )
    case 'undo':
      return library.startUndo(
        itemId,
        S.ExpectedModifiedSchema.parse(await request.json()).expectedModified,
      )
    case 'restore':
      return library.startRestore(
        itemId,
        S.ExpectedModifiedSchema.parse(await request.json()).expectedModified,
      )
    case 'replace': {
      const upload = await readUpload(request)
      return upload
        ? library.startReplace(itemId, upload.input, upload.expectedModified)
        : null
    }
    case 'regenerate':
      return library.startRegenerate(
        S.RegenerateRequestSchema.parse(await request.json()).ids,
      )
  }
}

function faultRoute(route: FaultRoute, method: 'post', path: string) {
  return http[method](
    `${LIBRARY_PREFIX}${path}`,
    async ({ request, params }) => {
      const mock = mockContext()
      if (!mock.session.loggedIn) {
        return undefined
      }
      const fault = takeFault(route)
      if (fault === null) {
        return undefined
      }
      const library = mock.library
      library.tick()
      if (mock.settings.latency.write > 0) {
        await delay(mock.settings.latency.write)
      }
      const itemId = route === 'regenerate' ? null : idOf(params.id)
      if (fault === 'stale' || fault === 'error' || fault === 'lost') {
        const ids =
          route === 'regenerate'
            ? S.RegenerateRequestSchema.parse(await request.json()).ids
            : []
        return startSynthetic(fault, route, itemId, library, ids)
      }
      const jobId = await startReal(route, itemId ?? 0, request, library)
      if (jobId === null) {
        return undefined
      }
      jobFaults.set(jobId, {
        fault,
        itemId,
        startedAt: library.now(),
        synthetic: null,
      })
      return json(S.JobAcceptedSchema, { jobId }, { status: 202 })
    },
  )
}

/** What a faulted job reads now. */
function bend(
  lookup: JobLookup,
  fault: JobFault,
  library: FakeLibrary,
): JobLookup {
  const now = library.now()
  if (fault.synthetic) {
    if (fault.fault === 'lost') {
      return { id: lookup.id, state: 'not_found' }
    }
    const at = isoTime(fault.startedAt)
    const common = {
      id: lookup.id,
      createdAt: at,
      updatedAt: at,
      progress: null,
      result: null,
    }
    const settled = now - fault.startedAt >= 300
    const state = settled ? ('failed' as const) : ('running' as const)
    const error = settled ? fault.synthetic.error : null
    if (fault.synthetic.kind === 'regenerate') {
      return {
        ...common,
        kind: 'regenerate',
        state,
        error,
        itemIds: fault.synthetic.ids,
      }
    }
    return {
      ...common,
      kind: fault.synthetic.kind as 'edit',
      state,
      error,
      itemId: fault.itemId ?? 0,
    }
  }
  if (lookup.state === 'not_found' || lookup.state === 'dismissed') {
    return lookup
  }
  if (fault.fault === 'slow' && now - fault.startedAt < slowMs) {
    return {
      ...lookup,
      state: 'running',
      error: null,
      result: null,
      progress:
        lookup.kind === 'regenerate'
          ? {
              done: Math.floor(
                (lookup.itemIds.length * (now - fault.startedAt)) / slowMs,
              ),
              total: lookup.itemIds.length,
              unit: 'items',
            }
          : null,
    } as JobLookup
  }
  if (
    fault.fault === 'lost-applied' &&
    (lookup.state === 'succeeded' || lookup.state === 'failed')
  ) {
    return { id: lookup.id, state: 'not_found' }
  }
  if (lookup.state !== 'succeeded' || lookup.kind === 'upload') {
    return lookup
  }
  if (fault.fault === 'applied' && lookup.kind !== 'regenerate') {
    return {
      ...lookup,
      state: 'failed',
      result: null,
      error: {
        code: 'wp_unexpected_response',
        message:
          'WordPress made the change, but the item could not be read back.',
        details: { applied: true, itemId: lookup.itemId },
      },
    }
  }
  if (
    fault.fault === 'url-changed' &&
    lookup.kind !== 'regenerate' &&
    lookup.result
  ) {
    return { ...lookup, result: { ...lookup.result, urlChanged: true } }
  }
  return lookup
}

const jobs = http.get(`${LIBRARY_PREFIX}jobs`, ({ request }) => {
  const mock = mockContext()
  if (!mock.session.loggedIn) {
    return undefined
  }
  const raw = new URL(request.url).searchParams.get('ids') ?? ''
  const ids = raw.split(',').filter(Boolean)
  if (
    ids.length === 0 ||
    ids.length > LIMITS.jobIds ||
    !ids.some((id) => jobFaults.has(id))
  ) {
    return undefined
  }
  const library = mock.library
  library.tick()
  const real = ids.filter((id) => !jobFaults.get(id)?.synthetic)
  const looked = new Map(
    library.jobLookups(real, false).map((lookup) => [lookup.id, lookup]),
  )
  return json(S.JobsResponseSchema, {
    jobs: ids.map((id) => {
      const fault = jobFaults.get(id)
      const lookup = looked.get(id) ?? { id, state: 'not_found' as const }
      return fault ? bend(lookup, fault, library) : lookup
    }),
  })
})

export const handlers: HttpHandler[] = [
  faultRoute('edit', 'post', 'items/:id/edit'),
  faultRoute('undo', 'post', 'items/:id/edit/undo'),
  faultRoute('restore', 'post', 'items/:id/restore'),
  faultRoute('replace', 'post', 'items/:id/replace'),
  faultRoute('regenerate', 'post', 'items/regenerate'),
  jobs,
]
