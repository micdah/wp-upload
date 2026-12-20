import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { getResponse, HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { coreStore } from '../../core/state'
import { resetSession } from '../../core/state/sessionReset'
import { setToastBackendForTesting } from '../../core/ui/toast'
import { getPendingRows } from '../../core/uploads/pending'
import { urlStore } from '../../core/url/useUrlState'
import { handlers as fakeHandlers } from '../../mocks/handlers'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { queue, resetUploads } from './runtime'

// Upload in the states around it: offline, the Trash view, per-user
// FileBird, filters that hide an upload, and a logout.

failOnReactWarnings()
afterEach(() => {
  act(() => resetUploads())
  setToastBackendForTesting(null)
  cleanupLibrary()
})

vi.mock('../inspector', () => ({
  InspectorPanel: () => null,
  register: () => {},
}))

async function png(name: string): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = 30
  canvas.height = 20
  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((result) => resolve(result as Blob), 'image/png'),
  )
  return new File([blob], name, { type: 'image/png' })
}

function dispatch(type: 'dragover' | 'drop', files: File[]): void {
  const transfer = new DataTransfer()
  for (const file of files) transfer.items.add(file)
  act(() => {
    document.body.dispatchEvent(
      new DragEvent(type, {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
}

/**
 * Drags files over the window until the overlay shows. A browser repeats
 * `dragover` while a drag lasts, and one alone ends the drag after a second,
 * which a first load of the overlay's chunk can outlast.
 */
async function dragUntilOverlay(files: File[]): Promise<HTMLElement> {
  const transfer = new DataTransfer()
  for (const file of files) transfer.items.add(file)
  return waitFor(() => {
    document.body.dispatchEvent(
      new DragEvent('dragover', {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    )
    const overlay = document.querySelector<HTMLElement>(
      '[data-mm-drop-overlay]',
    )
    expect(overlay).not.toBeNull()
    return overlay as HTMLElement
  })
}

function tray(): HTMLElement {
  return screen.getByRole('region', { name: 'Uploads' })
}

function uploadButton(): HTMLElement {
  return within(screen.getByRole('banner')).getByRole('button', {
    name: 'Upload',
  })
}

async function waitForLanding(): Promise<void> {
  await waitFor(
    () => expect(tray().textContent).toContain('Done · 1 uploaded'),
    { timeout: 10_000 },
  )
  await waitFor(() => expect(getPendingRows()).toHaveLength(0))
}

describe('upload states', () => {
  it('refuses drops while WordPress is unreachable, and says so', async () => {
    const toasts: string[] = []
    setToastBackendForTesting({
      show: (notification) => toasts.push(String(notification.message)),
      hide: () => {},
    })
    await renderLibrary()
    act(() => coreStore.getState().setConnectivity('offline'))
    await waitFor(() =>
      expect(uploadButton().getAttribute('aria-disabled')).toBe('true'),
    )
    const file = await png('blocked.png')
    const overlay = await dragUntilOverlay([file])
    expect(overlay.dataset.blocked).toBeDefined()
    expect(overlay.textContent).toContain(
      'Uploads are paused while WordPress is unreachable',
    )
    dispatch('drop', [file])
    expect(toasts).toContain(
      'Uploads are paused while WordPress is unreachable',
    )
    expect(queue.getSnapshot().entries).toHaveLength(0)
    await waitFor(
      () => expect(document.querySelector('[data-mm-drop-overlay]')).toBeNull(),
      { timeout: 3000 },
    )
  })

  it('uploads a drop in the Trash view to Uncategorized, and the overlay says so', async () => {
    await renderLibrary({
      scenario: 'trash',
      search: '?folder=trash',
      settings: { jobSpeed: 0.2 },
      waitForGrid: false,
    })
    await screen.findByRole('button', { name: 'Upload' })
    const file = await png('from-trash.png')
    const overlay = await dragUntilOverlay([file])
    expect(overlay.textContent).toContain('Drop to upload to “Uncategorized”')
    dispatch('drop', [file])
    await waitFor(() => expect(queue.getSnapshot().entries).toHaveLength(1))
    expect(queue.getSnapshot().entries[0]?.folder).toBe(0)
    await waitForLanding()
  })

  it('says when per-user FileBird left the file in Uncategorized', async () => {
    await renderLibrary({
      scenario: 'per-user',
      search: '?folder=7',
      settings: { jobSpeed: 0.2 },
    })
    dispatch('drop', [await png('per-user.png')])
    await waitForLanding()
    expect(tray().textContent).toContain('not filed in “Spring campaign”')
  })

  it('shows the warning of an upload WordPress partly refused after saving it', async () => {
    const warning =
      'WordPress saved the file but then refused part of the upload (HTTP 400)'
    await renderLibrary({
      settings: { jobSpeed: 0.2 },
      handlers: [
        // The fake's answer, with the server's upload warning on success.
        http.get('*/api/library/upload/jobs', async ({ request }) => {
          const response = await getResponse(fakeHandlers, request)
          const body = (await response?.json()) as {
            jobs: { state: string; result?: object | null }[]
          }
          for (const job of body.jobs) {
            if (job.state === 'succeeded' && job.result) {
              job.result = { ...job.result, warning }
            }
          }
          return HttpResponse.json(body)
        }),
      ],
    })
    dispatch('drop', [await png('partly-refused.png')])
    await waitForLanding()
    expect(tray().textContent).toContain(warning)
  })

  it('keeps an upload the filters hide in the tray only, with Clear filters to show', async () => {
    await renderLibrary({
      search: '?type=video',
      settings: { jobSpeed: 0.2 },
    })
    dispatch('drop', [await png('hidden-by-filter.png')])
    await waitFor(() => expect(getPendingRows()).toHaveLength(1))
    // The type filter excludes it: no pending tile in this view.
    expect(document.querySelectorAll('[data-mm-pending]')).toHaveLength(0)
    await waitForLanding()
    const clear = within(tray()).getByRole('button', {
      name: 'Clear filters to show',
    })
    await userEvent.click(clear)
    expect(urlStore().get().type).toBeNull()
    const id = queue.getSnapshot().entries[0]?.itemId as number
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-mm-tile')).toBe(
        String(id),
      ),
    )
  })

  it('a logout cancels the queue and clears the tray and pending tiles', async () => {
    await renderLibrary({ settings: { jobSpeed: 5 } })
    dispatch('drop', [await png('cut-short.png')])
    await waitFor(() => expect(getPendingRows()).toHaveLength(1))
    await screen.findByRole('region', { name: 'Uploads' })
    act(() => resetSession())
    expect(queue.getSnapshot().entries).toHaveLength(0)
    expect(getPendingRows()).toHaveLength(0)
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Uploads' })).toBeNull(),
    )
  })

  it('a logout cancels a processing job before the logout request', async () => {
    const requests: string[] = []
    // Resolvers that return nothing fall through to the fake.
    await renderLibrary({
      settings: { jobSpeed: 5 },
      handlers: [
        http.delete('*/api/library/upload/jobs/:id', () => {
          requests.push('cancel')
        }),
        http.delete('*/session', () => {
          requests.push('logout')
        }),
      ],
    })
    dispatch('drop', [await png('cut-short.png')])
    await waitFor(
      () => expect(queue.getSnapshot().entries[0]?.status).toBe('processing'),
      { timeout: 5000 },
    )
    const account = screen.getByRole('button', { name: 'Account' })
    await userEvent.click(account)
    const logOut = await screen.findByRole('menuitem', { name: 'Log out' })
    // Its tooltip must not hide the menu's ARIA from the button.
    expect(account.getAttribute('aria-haspopup')).toBe('menu')
    expect(account.getAttribute('aria-expanded')).toBe('true')
    await userEvent.click(logOut)
    await screen.findByRole('heading', { name: 'Log in' }, { timeout: 10_000 })
    expect(requests).toEqual(['cancel', 'logout'])
  })
})
