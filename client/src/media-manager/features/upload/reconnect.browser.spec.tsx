import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UploadJob } from '../../../../../shared/library-api'
import { getPendingRows } from '../../core/uploads/pending'
import { mockContext } from '../../mocks/context'
import type { UploadInput } from '../../mocks/fake/library'
import { failOnReactWarnings } from '../../test/consoleErrors'
import {
  cleanupLibrary,
  pollRevNow,
  renderLibrary,
} from '../../test/renderLibrary'
import { resetUploads } from './runtime'

// Reconnecting to the server's upload jobs in Chromium over the mock
// library: jobs this page didn't start show up in the tray and as pending
// tiles, the tray says when the page may close, and leaving asks first
// while files are only in this browser.

failOnReactWarnings()
afterEach(() => {
  act(() => resetUploads())
  cleanupLibrary()
})

vi.mock('../inspector', () => ({
  InspectorPanel: () => null,
  register: () => {},
}))

async function png(name: string, width = 60, height = 40): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context) {
    context.fillStyle = '#7c5cff'
    context.fillRect(0, 0, width, height)
  }
  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((result) => resolve(result as Blob), 'image/png'),
  )
  return new File([blob], name, { type: 'image/png' })
}

async function input(name: string, width = 90, height = 30) {
  const file = await png(name, width, height)
  return {
    name,
    type: file.type,
    size: file.size,
    blob: file,
    width,
    height,
  } satisfies UploadInput
}

function drop(files: File[]): void {
  const transfer = new DataTransfer()
  for (const file of files) transfer.items.add(file)
  act(() => {
    for (const type of ['dragover', 'drop']) {
      document.body.dispatchEvent(
        new DragEvent(type, {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
        }),
      )
    }
  })
}

function tray(): HTMLElement {
  return screen.getByRole('region', { name: 'Uploads' })
}

function row(name: string): HTMLElement {
  const item = within(tray())
    .getAllByRole('listitem')
    .find((element) => element.textContent?.includes(name))
  if (!item) throw new Error(`No tray row for ${name}`)
  return item
}

/** Whether leaving the page now would ask first. */
function leavingAsks(): boolean {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

/** A server upload job that started before this page opened. */
function earlierJob(patch: Partial<UploadJob>): UploadJob {
  return {
    id: 'job',
    kind: 'upload',
    state: 'processing',
    createdAt: '2026-11-22T12:00:00Z',
    updatedAt: '2026-11-22T12:00:05Z',
    progress: null,
    error: null,
    filename: 'x.png',
    folder: null,
    size: 1000,
    mime: 'image/png',
    width: 120,
    height: 80,
    batch: 'earlier',
    result: null,
    ...patch,
  }
}

describe('reconnecting to server uploads', () => {
  it('finds the server’s uploads when the page loads, as after a reload', async () => {
    const running = earlierJob({
      id: 'job-running',
      filename: 'still-going.png',
    })
    const failed = earlierJob({
      id: 'job-failed',
      filename: 'gave-up.png',
      state: 'failed',
      error: { code: 'wp_error', message: 'WordPress could not take it.' },
    })
    await renderLibrary({
      handlers: [
        // The server has uploads from before the reload: the first rev poll
        // says so, the list names them, and the running one keeps running.
        http.get('*/api/library/rev', () =>
          HttpResponse.json({
            ...mockContext().library.revResponse(),
            uploads: 'before-reload',
          }),
        ),
        http.get('*/api/library/upload/jobs', ({ request }) => {
          const ids = new URL(request.url).searchParams.get('ids')
          if (ids === null)
            return HttpResponse.json({ jobs: [running, failed] })
          return HttpResponse.json({
            jobs: ids
              .split(',')
              .map((id) =>
                id === running.id ? running : { id, state: 'not_found' },
              ),
          })
        }),
      ],
    })

    await waitFor(() => expect(row('still-going.png')).toBeDefined())
    expect(tray()).not.toHaveAttribute('data-collapsed')
    expect(
      within(tray()).getByText(/^Started before this page opened · /),
    ).toBeVisible()
    expect(row('still-going.png').textContent).toContain('Processing')
    expect(row('gave-up.png').textContent).toContain(
      'Drop the file again to retry.',
    )
    expect(getPendingRows()).toEqual([
      expect.objectContaining({
        name: 'still-going.png',
        width: 120,
        height: 80,
        folder: 0,
      }),
      expect.objectContaining({ name: 'gave-up.png' }),
    ])
    // The failed tile offers no Retry either: the page doesn't have the file.
    await waitFor(() =>
      expect(
        document.querySelectorAll('[data-mm-pending][data-upload="error"]'),
      ).toHaveLength(1),
    )
    expect(
      document.querySelector(
        '[data-mm-pending][data-upload="error"] [aria-label="Retry upload"]',
      ),
    ).toBeNull()
  })

  it('picks up an upload started elsewhere: a collapsed tray, its label and a pending tile; cancel reaches the server', async () => {
    // Slow enough that the job is still unfinished whatever the poll's timing.
    const { mock } = await renderLibrary({
      search: '?folder=7',
      settings: { jobSpeed: 1000 },
    })
    mock.library.startUpload(await input('from-ipad.png'), 7, 'ipad-batch')
    pollRevNow()

    await waitFor(() => expect(tray()).toHaveAttribute('data-collapsed'))
    expect(tray().textContent).toContain('Processing 1 of 1')
    expect(getPendingRows()).toEqual([
      expect.objectContaining({
        name: 'from-ipad.png',
        width: 90,
        height: 30,
        folder: 7,
      }),
    ])
    expect(document.querySelector('[data-mm-pending]')?.textContent).toContain(
      'from-ipad.png',
    )

    await userEvent.click(
      within(tray()).getByRole('button', { name: 'Expand uploads' }),
    )
    expect(
      within(tray()).getByText(/^Started in another window or device · /),
    ).toBeVisible()
    expect(tray().textContent).toContain(
      'These uploads run on the server. You can close this page, and they finish without it.',
    )

    await userEvent.click(
      within(row('from-ipad.png')).getByRole('button', {
        name: 'Cancel from-ipad.png',
      }),
    )
    await waitFor(() => expect(mock.library.uploadJobList().jobs).toEqual([]))
    expect(getPendingRows()).toEqual([])
  })

  it('labels this page’s own batch too while the tray holds one from another page', async () => {
    const held = new Promise<void>(() => {})
    const { mock } = await renderLibrary({
      search: '?folder=7',
      settings: { jobSpeed: 1000 },
      handlers: [
        // This page's file stays on its way, so its row stays put.
        http.post('*/api/library/upload', async () => {
          await held
          return undefined
        }),
      ],
    })
    mock.library.startUpload(await input('from-ipad.png'), 7, 'ipad-batch')
    pollRevNow()
    await waitFor(() => expect(tray()).toHaveAttribute('data-collapsed'))
    await userEvent.click(
      within(tray()).getByRole('button', { name: 'Expand uploads' }),
    )

    drop([await png('mine.png')])
    await waitFor(() => expect(row('mine.png')).toBeDefined())
    const labels = within(tray())
      .getAllByText(/^Started /)
      .map((label) => label.textContent?.replace(/ · .*$/, ''))
    expect(labels).toEqual([
      'Started on this page',
      'Started in another window or device',
    ])
  })

  it('offers no Retry for a failed upload from another page, and removing it tells the server', async () => {
    const failed: UploadJob = {
      id: 'job-failed',
      kind: 'upload',
      state: 'failed',
      createdAt: '2026-11-22T12:00:00Z',
      updatedAt: '2026-11-22T12:00:05Z',
      progress: null,
      error: { code: 'wp_error', message: 'WordPress could not take it.' },
      filename: 'broken.png',
      folder: null,
      size: 1000,
      mime: 'image/png',
      width: null,
      height: null,
      batch: 'other',
      result: null,
    }
    const dismissed: string[] = []
    const { mock } = await renderLibrary({
      handlers: [
        http.get('*/api/library/upload/jobs', ({ request }) =>
          new URL(request.url).searchParams.has('ids')
            ? undefined
            : HttpResponse.json({ jobs: [failed] }),
        ),
        http.delete('*/api/library/upload/jobs/:id', ({ params }) => {
          dismissed.push(String(params.id))
          return new HttpResponse(null, { status: 204 })
        }),
      ],
    })
    // A real job makes the rev poll's `uploads` change.
    mock.library.startUpload(await input('trigger.png'), 0)
    pollRevNow()

    // Found after the first list: from another page, so collapsed.
    await waitFor(() => expect(tray()).toHaveAttribute('data-collapsed'))
    await userEvent.click(
      within(tray()).getByRole('button', { name: 'Expand uploads' }),
    )
    expect(
      within(tray()).getByText(/^Started in another window or device · /),
    ).toBeVisible()
    const failedRow = row('broken.png')
    expect(failedRow.textContent).toContain('WordPress could not take it.')
    expect(failedRow.textContent).toContain('Drop the file again to retry.')
    expect(
      within(failedRow).queryByRole('button', { name: /Retry/ }),
    ).toBeNull()
    expect(
      within(tray()).queryByRole('button', { name: 'Retry all failed' }),
    ).toBeNull()

    await userEvent.click(
      within(failedRow).getByRole('button', {
        name: 'Remove broken.png from the list',
      }),
    )
    await waitFor(() => expect(dismissed).toEqual(['job-failed']))
  })

  it('says to keep the page open and asks before leaving only while files are still being sent', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    // Slow jobs: the files stay on the server, unfinished, for the check.
    await renderLibrary({
      settings: { jobSpeed: 1000 },
      handlers: [
        http.post('*/api/library/upload', async () => {
          await held
          return undefined
        }),
      ],
    })
    expect(leavingAsks()).toBe(false)
    drop([await png('one.png'), await png('two.png')])

    await waitFor(() =>
      expect(tray().textContent).toContain(
        '2 files are still being sent from this browser. Keep this page open until they reach the server.',
      ),
    )
    expect(leavingAsks()).toBe(true)

    release()
    await waitFor(() =>
      expect(tray().textContent).toContain(
        'All 2 files are on the server. You can close this page, and they finish uploading without it.',
      ),
    )
    expect(leavingAsks()).toBe(false)
  })
})
