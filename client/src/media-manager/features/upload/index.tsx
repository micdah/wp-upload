// The `upload` feature: drop anywhere, the Upload button and `U` (the native
// picker), the upload queue, pending tiles and the tray.
//
// This entry is in the initial chunk, so it only holds what must be there
// at once: the commands, the toolbar button, the picker (iOS opens it only
// inside the tap's own handler) and the window's file-drag listener, which
// claims every file drop so the browser never opens the file. The queue,
// the tray and the overlay are one lazy chunk (lazy.ts), fetched when the
// browser is idle or when files arrive first.
//
// It also watches the rev poll's `uploads`: when the server's upload list
// changes (a reload, another tab or device), the runtime reconnects.

import { Button, Tooltip } from '@mantine/core'
import {
  hashKey,
  type QueryClient,
  useQueryClient,
} from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import type {
  RevResponse,
  UploadConfig,
} from '../../../../../shared/library-api'
import {
  type Availability,
  implementCommand,
} from '../../core/commands/registry'
import { useCommand } from '../../core/commands/useCommand'
import { libraryKeys } from '../../core/data/keys'
import { can } from '../../core/perms'
import { coreStore, useCore } from '../../core/state'
import { UploadIcon } from '../../core/ui/icons'
import { toast } from '../../core/ui/toast'
import { registerToolbarItem } from '../../shell/slots'
import { setFileDrag } from './drag'

declare module '../../core/commands/registry' {
  interface CommandMap {
    /** Opens the upload tray and moves focus into it (the palette's Show uploads). */
    'upload.show-tray': undefined
  }
}

type Lazy = typeof import('./lazy')

let queryClient: QueryClient | null = null
let module: Lazy | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

let dragEnd: ReturnType<typeof setTimeout> | undefined

function load(): Promise<Lazy> {
  return import('./lazy').then((loaded) => {
    if (!module) {
      loaded.bindQueryClient(queryClient)
      module = loaded
      notify()
    }
    return loaded
  })
}

/**
 * Reconnects whenever the rev poll's `uploads` changes. It starts out null,
 * so a server without upload jobs costs nothing at boot. What the first
 * answer lists came before this page (a reload); anything later, from
 * another tab or device. The server's and the browser's clocks never meet.
 */
function watchServerUploads(client: QueryClient): () => void {
  const revHash = hashKey(libraryKeys.rev())
  let handled: string | null = null
  let firstListed = false
  const check = () => {
    const rev = client.getQueryData<RevResponse>(libraryKeys.rev())
    if (!rev) return
    const uploads = rev.uploads ?? null
    if (uploads === null) firstListed = true
    if (uploads === handled) return
    handled = uploads
    const origin = firstListed ? 'elsewhere' : 'before'
    // A failure (the chunk or the list didn't load) asks again at the next
    // rev poll.
    const retryLater = () => {
      if (handled === uploads) handled = null
    }
    load()
      .then((loaded) => loaded.reconnect(origin))
      .then((listed) => {
        if (listed) firstListed = true
        else retryLater()
      }, retryLater)
  }
  check()
  return client.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.query.queryHash === revHash) check()
  })
}

/** Hands files to the queue, unless uploads are blocked (offline, …). */
function receive(files: File[]): void {
  if (files.length === 0) return
  const allowed = can('upload')
  if (!allowed.ok) {
    toast({
      message:
        allowed.code === 'offline'
          ? 'Uploads are paused while WordPress is unreachable'
          : `Can’t upload: ${allowed.reason}`,
      tone: 'warning',
    })
    return
  }
  load().then(
    (loaded) => loaded.addFiles(files),
    () =>
      toast({
        message: 'Couldn’t start the upload. Reload the page and try again.',
        tone: 'error',
      }),
  )
}

/** The picker's `accept`: every allowed MIME type and extension. */
function acceptOf(config: UploadConfig | undefined): string {
  return (config?.mimes ?? [])
    .flatMap((entry) => [
      entry.mime,
      ...entry.extensions.map((extension) => `.${extension}`),
    ])
    .join(',')
}

let picker: HTMLInputElement | null = null

/** The native multi-file picker, limited to the site's types. */
function openPicker(): void {
  if (!picker) {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.hidden = true
    input.dataset.mmUploadPicker = ''
    input.addEventListener('change', () => {
      const files = [...(input.files ?? [])]
      input.value = ''
      receive(files)
    })
    document.body.append(input)
    picker = input
  }
  picker.accept = acceptOf(coreStore.getState().bootstrap?.site?.upload)
  picker.click()
}

/**
 * Files are dragged, and not over a local drop zone (the editor's Replace)
 * that takes them.
 */
function fileDragOf(event: DragEvent): 'window' | 'zone' | null {
  if (!event.dataTransfer?.types.includes('Files')) return null
  const target = event.target
  return target instanceof Element && target.closest('[data-mm-drop-zone]')
    ? 'zone'
    : 'window'
}

/**
 * Claims every file drop outside local drop zones (tile drags carry no
 * files) and tracks the drag for the overlay. Plain window listeners rather
 * than Pragmatic's external adapter: loaded lazily, the adapter misses the
 * first drag (it starts on the `dragenter` into the window), and these work
 * the same in Safari. The drag ends on drop, on a `dragleave` past the
 * window's edge, or once `dragover` stops (sent at least every 350 ms ±
 * 200 ms while a drag is over the page): the drag left the window or was
 * cancelled. Safari's `dragleave` has no relatedTarget, so the edge test
 * uses the pointer's position.
 */
function installDropListeners(): () => void {
  const over = (event: DragEvent) => {
    const kind = fileDragOf(event)
    if (!kind) return
    clearTimeout(dragEnd)
    if (kind === 'zone') {
      setFileDrag(false)
      return
    }
    event.preventDefault()
    if (!module) load().catch(() => {})
    setFileDrag(true)
    dragEnd = setTimeout(() => setFileDrag(false), 1000)
  }
  const leave = (event: DragEvent) => {
    const { clientX: x, clientY: y } = event
    if (x <= 0 || y <= 0 || x >= innerWidth || y >= innerHeight) {
      clearTimeout(dragEnd)
      setFileDrag(false)
    }
  }
  const drop = (event: DragEvent) => {
    const kind = fileDragOf(event)
    if (!kind) return
    clearTimeout(dragEnd)
    setFileDrag(false)
    if (kind === 'zone') return
    event.preventDefault()
    receive([...(event.dataTransfer?.files ?? [])])
  }
  window.addEventListener('dragover', over)
  window.addEventListener('drop', drop)
  window.addEventListener('dragleave', leave)
  return () => {
    window.removeEventListener('dragleave', leave)
    window.removeEventListener('dragover', over)
    window.removeEventListener('drop', drop)
  }
}

/**
 * Mounted once by the shell: binds the QueryClient, claims file drops,
 * fetches the lazy chunk when the browser is idle (so the overlay is there
 * before the first drag), then shows the overlay and the tray.
 */
export function UploadLayer() {
  const client = useQueryClient()
  useEffect(() => {
    queryClient = client
    module?.bindQueryClient(client)
    return () => {
      queryClient = null
      module?.bindQueryClient(null)
    }
  }, [client])
  useEffect(installDropListeners, [])
  useEffect(() => watchServerUploads(client), [client])
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((run) => setTimeout(run, 300))
    // A failed fetch is retried when files arrive.
    idle(() => void load().catch(() => {}))
  }, [])
  const loaded = useSyncExternalStore(subscribe, () => module)
  return (
    loaded && (
      <>
        <loaded.DropOverlay />
        <loaded.Tray />
      </>
    )
  )
}

/** The toolbar's one primary button; icon only below 600 px. */
function UploadButton() {
  const upload = useCommand('upload.pick')
  const phone = useCore((state) => state.viewport === 'phone')
  return (
    <Tooltip
      label={
        upload.enabled
          ? `Upload files${upload.shortcut ? ` (${upload.shortcut})` : ''}`
          : `Upload: ${upload.reason}`
      }
      openDelay={400}
      withinPortal
      events={{ hover: true, focus: true, touch: false }}
    >
      <Button
        size='sm'
        px={phone ? 'xs' : undefined}
        leftSection={phone ? undefined : <UploadIcon size={16} aria-hidden />}
        aria-label='Upload'
        aria-disabled={!upload.enabled || undefined}
        data-disabled={!upload.enabled || undefined}
        onClick={upload.run}
      >
        {phone ? <UploadIcon size={18} aria-hidden /> : 'Upload'}
      </Button>
    </Tooltip>
  )
}

const OK: Availability = { ok: true }

let registered = false

/** Wires the upload commands and the toolbar button. Idempotent. */
export function register(): void {
  if (registered) return
  registered = true
  implementCommand('upload.pick', {
    available: () => can('upload'),
    run: openPicker,
  })
  implementCommand('upload.retry', {
    available: ({ key }) => {
      const allowed = can('upload')
      if (!allowed.ok) return allowed
      return module?.canRetry(String(key))
        ? OK
        : { ok: false, code: 'not-failed', reason: 'Nothing to retry' }
    },
    run: ({ key }) => module?.retry([String(key)]),
  })
  implementCommand(
    'upload.show-tray',
    {
      available: () =>
        (module?.trayRowCount() ?? 0) > 0
          ? OK
          : { ok: false, code: 'no-uploads', reason: 'No uploads yet' },
      run: () => module?.showTray(),
    },
    { label: 'Show uploads', group: 'Files' },
  )
  registerToolbarItem({
    id: 'upload.button',
    slot: 'end',
    order: 10,
    Component: UploadButton,
  })
}
