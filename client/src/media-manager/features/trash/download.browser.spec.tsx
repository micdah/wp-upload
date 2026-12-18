import { notifications } from '@mantine/notifications'
import { act, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { getCurrentCollection } from '../../core/collection/hooks'
import { runCommand } from '../../core/commands/registry'
import { coreStore } from '../../core/state'
import { subscribeAnnouncements } from '../../core/ui/announce'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { mockNetwork } from '../../test/msw'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { downloadError } from './download'
import { formatBytes } from './model'

// Download through the real app: one file
// at once in a hidden frame, several one by one when asked, and the
// server's JSON error read back from the frame.

failOnReactWarnings()
afterEach(() => {
  for (const frame of document.querySelectorAll('iframe[data-mm-download]')) {
    frame.remove()
  }
  cleanupLibrary()
  window.localStorage.clear()
  act(() => notifications.clean())
})

const FRAME = 'iframe[data-mm-download]'

function frames(): HTMLIFrameElement[] {
  return [...document.querySelectorAll<HTMLIFrameElement>(FRAME)]
}

function tiles(): HTMLElement[] {
  return screen.getAllByRole('gridcell')
}

function idOf(tile: HTMLElement | undefined): number {
  return Number(tile?.dataset.mmTile)
}

function download(): void {
  act(() => {
    runCommand('items.download')
  })
}

/** Records the download requests; answers them with `answer`, else the fake. */
function recordDownloads(answer?: () => Response) {
  const requested: string[] = []
  mockNetwork.use(
    http.get('*/api/library/items/:id/download', ({ request }) => {
      const url = new URL(request.url)
      requested.push(
        `${url.pathname.replace(/.*\/api\//, 'api/')}${url.search}`,
      )
      return answer?.()
    }),
  )
  return requested
}

async function expectToast(text: string | RegExp): Promise<void> {
  expect(
    await screen.findAllByText(text, {}, { timeout: 3000 }),
  ).not.toHaveLength(0)
}

describe('Download', () => {
  it('one item: a toast with the file and size, and a hidden frame on a relative URL', async () => {
    const library = await renderLibrary()
    const requested = recordDownloads()
    const user = userEvent.setup()
    const tile = tiles()[0] as HTMLElement
    const id = idOf(tile)
    const item = library.mock.library.item(id)
    await user.click(tile)
    download()

    const size = formatBytes(item?.filesize ?? null)
    expect(size).not.toBeNull()
    await expectToast(`Downloading “${item?.filename}” · ${size}`)
    await waitFor(() => expect(frames()).toHaveLength(1))
    const frame = frames()[0] as HTMLIFrameElement
    expect(frame.getAttribute('src')).toBe(
      `api/library/items/${id}/download?variant=original`,
    )
    expect(frame.hidden).toBe(true)
    expect(frame.getAttribute('aria-hidden')).toBe('true')
    expect(frame.tabIndex).toBe(-1)
    await waitFor(() =>
      expect(requested).toEqual([
        `api/library/items/${id}/download?variant=original`,
      ]),
    )
    // An attachment renders nothing: no error.
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(screen.queryByText(/^Couldn’t download/)).toBeNull()
  })

  it('`ids`: downloads those items, not the selection (the item menu)', async () => {
    await renderLibrary()
    const requested = recordDownloads()
    const [a, b, c] = [...(getCurrentCollection()?.ids ?? [])].slice(0, 3) as [
      number,
      number,
      number,
    ]
    act(() => coreStore.getState().setSelection([a, b]))
    act(() => {
      runCommand('items.download', { ids: [c] })
    })
    await waitFor(() =>
      expect(requested).toEqual([
        `api/library/items/${c}/download?variant=original`,
      ]),
    )
  })

  it('several items: asks first, then downloads them one after another', async () => {
    await renderLibrary()
    const requested = recordDownloads()
    const ids = [...(getCurrentCollection()?.ids ?? [])].slice(0, 3)
    act(() => coreStore.getState().setSelection(ids))
    download()

    await expectToast(
      'ZIP download isn’t available yet. Download the 3 files one by one? Your browser may ask to allow multiple downloads',
    )
    expect(frames()).toHaveLength(0)
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Download 3' }))
    await expectToast('Starting 3 downloads')
    // One at a time, a moment apart.
    await waitFor(() => expect(frames().length).toBeGreaterThanOrEqual(1))
    expect(frames().length).toBeLessThan(3)
    await waitFor(() => expect(frames()).toHaveLength(3), { timeout: 5000 })
    expect(frames().map((frame) => frame.getAttribute('src'))).toEqual(
      ids.map((id) => `api/library/items/${id}/download?variant=original`),
    )
    await waitFor(() => expect(requested).toHaveLength(3))
  })

  it('a JSON error instead of the file says what the server said', async () => {
    const library = await renderLibrary()
    recordDownloads(() =>
      HttpResponse.json(
        {
          code: 'wp_unreachable',
          message: 'WordPress didn’t answer in time.',
        },
        { status: 502 },
      ),
    )
    const user = userEvent.setup()
    const tile = tiles()[0] as HTMLElement
    const filename = library.mock.library.item(idOf(tile))?.filename
    await user.click(tile)
    download()

    await expectToast(
      `Couldn’t download “${filename}”: WordPress didn’t answer in time.`,
    )
    // The frame has done its job.
    await waitFor(() => expect(frames()).toHaveLength(0))
  })

  it('with nothing targeted, the command is unavailable, and the action says what to do', async () => {
    await renderLibrary()
    expect(coreStore.getState().selection.size).toBe(0)
    expect(coreStore.getState().focus).toBeNull()
    const heard: string[] = []
    const unsubscribe = subscribeAnnouncements((text) => heard.push(text))
    try {
      let ran = true
      act(() => {
        ran = runCommand('items.download')
      })
      expect(ran).toBe(false)
      // The palette and buttons show it disabled; the action itself
      // announces, should anything call it without a target.
      const actions = await import('./actions')
      await act(() => actions.downloadTargets())
      expect(heard).toContain('Select media to download first')
      expect(frames()).toHaveLength(0)
    } finally {
      unsubscribe()
    }
  })
})

describe('downloadError', () => {
  function documentWith(text: string | null): Document {
    const doc = document.implementation.createHTMLDocument('')
    if (text !== null) {
      const pre = doc.createElement('pre')
      pre.textContent = text
      doc.body.append(pre)
    }
    return doc
  }

  it('is null for no document or an empty one (an attachment)', () => {
    expect(downloadError(null)).toBeNull()
    expect(downloadError(documentWith(null))).toBeNull()
    expect(downloadError(documentWith('  \n '))).toBeNull()
  })

  it('reads the message of a JSON error', () => {
    expect(
      downloadError(
        documentWith(
          '{"code":"wp_unreachable","message":"WordPress is down."}',
        ),
      ),
    ).toBe('WordPress is down.')
  })

  it('falls back to a general message for other documents', () => {
    const general = 'The server couldn’t send the file.'
    expect(downloadError(documentWith('<h1>502 Bad Gateway</h1>'))).toBe(
      general,
    )
    expect(downloadError(documentWith('{"code":"x"}'))).toBe(general)
    expect(downloadError(documentWith('{"message":""}'))).toBe(general)
    expect(downloadError(documentWith('{"message":42}'))).toBe(general)
  })

  it('handles a document without a body', () => {
    const doc = document.implementation.createDocument(null, 'svg', null)
    expect(downloadError(doc)).toBeNull()
  })
})
