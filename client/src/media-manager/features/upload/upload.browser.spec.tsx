import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { userEvent as browserUserEvent, page } from 'vitest/browser'
import { runCommand } from '../../core/commands/registry'
import { subscribeAnnouncements } from '../../core/ui/announce'
import { toast } from '../../core/ui/toast'
import { getPendingRows } from '../../core/uploads/pending'
import { getTileUploadState } from '../../core/uploads/tileState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { pickFiles } from '../../test/input'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { afterFrames, gate } from '../../test/settle'
import {
  CONCURRENCY_KEY,
  STILL_PROCESSING_AFTER_MS,
  type UploadStatus,
} from './queue/model'
import { queue, resetUploads } from './runtime'

// The upload feature in Chromium over the mock library: drops, pending
// tiles, the tray (rows, Retry, duplicates, the parallel-uploads setting),
// rejections, and the counts (uploads shown apart from the totals).

failOnReactWarnings()
afterEach(async () => {
  act(() => resetUploads())
  cleanupLibrary()
  await page.viewport(1280, 800)
})

vi.mock('../inspector', () => ({
  InspectorPanel: () => null,
  register: () => {},
}))

/** A real PNG of this size, so the probe and the fake both read it. */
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

function drop(files: File[]): void {
  const transfer = new DataTransfer()
  for (const file of files) transfer.items.add(file)
  act(() => {
    document.body.dispatchEvent(
      new DragEvent('dragover', {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    )
    document.body.dispatchEvent(
      new DragEvent('drop', {
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    )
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

function pendingTiles(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-mm-pending]')]
}

describe('upload', () => {
  it('drops files into the open folder: pending tiles, the counts, the tray, then real tiles', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const { mock } = await renderLibrary({
      search: '?folder=7',
      settings: { jobSpeed: 1 },
      handlers: [
        http.post('*/api/library/upload', async () => {
          await held
          return undefined
        }),
      ],
    })
    const before =
      mock.library.folderTree().folders.find((folder) => folder.id === 7)
        ?.count ?? 0
    const summary = document.querySelector('[data-mm-summary]') as HTMLElement
    await waitFor(() => expect(summary.textContent).toMatch(/^\d+ items/))
    const items = Number(summary.textContent?.match(/^(\d+) items/)?.[1])
    // The folder tree loads on its own; the count checks below need it.
    await waitFor(() =>
      expect(folderRow(/^Spring campaign/).textContent).toContain(
        String(before),
      ),
    )
    const files = [await png('alpha.png', 90, 30), await png('beta.png')]
    drop(files)
    await waitFor(() => expect(pendingTiles()).toHaveLength(2))
    // Newest batch first, in pick order; the box is the picture's own.
    expect(getPendingRows().map((row) => row.name)).toEqual([
      'alpha.png',
      'beta.png',
    ])
    expect(getPendingRows()[0]).toMatchObject({
      width: 90,
      height: 30,
      folder: 7,
    })
    // Pending tiles are outside the ARIA grid and never focusable.
    for (const tile of pendingTiles()) {
      expect(tile.closest('[role="grid"]')).toBeNull()
      expect(tile.closest('[aria-hidden="true"]')).not.toBeNull()
      expect(tile.tabIndex).toBe(-1)
    }
    // The totals show the uploads apart; the folder's count waits for
    // WordPress to have the files.
    await waitFor(() =>
      expect(summary.textContent).toMatch(
        new RegExp(`^${items} items · .* · 2 uploading$`),
      ),
    )
    expect(folderRow(/^Spring campaign/).textContent).toContain(String(before))
    expect(folderRow(/^Spring campaign/).textContent).not.toContain(
      String(before + 2),
    )
    expect(tray()).toBeVisible()
    release()
    await waitFor(
      () => expect(tray().textContent).toContain('Done · 2 uploaded'),
      {
        timeout: 10_000,
      },
    )
    await waitFor(() => expect(pendingTiles()).toHaveLength(0))
    await waitFor(() =>
      expect(folderRow(/^Spring campaign/).textContent).toContain(
        String(before + 2),
      ),
    )
    await waitFor(() =>
      expect(summary.textContent).toMatch(new RegExp(`^${items + 2} items`)),
    )
    expect(summary.textContent).not.toContain('uploading')
    const created = queue
      .getSnapshot()
      .entries.map((entry) => entry.itemId as number)
    expect(created.every((id) => id > 0)).toBe(true)
    for (const id of created) {
      expect(mock.library.item(id)?.folder).toBe(7)
      expect(getTileUploadState(id)).toBeNull()
      await waitFor(() =>
        expect(document.querySelector(`[data-mm-tile="${id}"]`)).not.toBeNull(),
      )
    }
  })

  it('says when a batch is done, and how many failed', async () => {
    const spoken: string[] = []
    const stop = subscribeAnnouncements((message) => spoken.push(message))
    try {
      await renderLibrary({ settings: { jobSpeed: 0.2 } })
      drop([await png('fine.png')])
      await waitFor(
        () => expect(spoken).toContain('Upload done: 1 file uploaded'),
        { timeout: 10_000 },
      )
      drop([await png('again.png'), await png('unlucky-mock-fail.png')])
      await waitFor(
        () => expect(spoken).toContain('2 files uploaded, 1 failed'),
        { timeout: 10_000 },
      )
      // A duplicate answered after the others finished ends the batch.
      act(() => resetUploads())
      spoken.length = 0
      drop([
        await png('portrait-cornelia-bu-chse-337.png'),
        await png('later.png'),
      ])
      const skip = await screen.findByRole('button', { name: 'Skip' })
      await waitFor(
        () =>
          expect(
            row('later.png').querySelector('[title="Uploaded"]'),
          ).not.toBeNull(),
        { timeout: 10_000 },
      )
      expect(spoken.some((text) => text.startsWith('Upload done'))).toBe(false)
      skip.focus()
      await userEvent.keyboard('{Enter}')
      await waitFor(() =>
        expect(spoken).toContain('Upload done: 1 file uploaded'),
      )
    } finally {
      stop()
    }
  })

  it('rejects types the site doesn’t allow, without a tile or Retry', async () => {
    await renderLibrary()
    drop([new File(['MZ'], 'setup.exe', { type: 'application/x-msdownload' })])
    await waitFor(() => expect(row('setup.exe')).toBeVisible())
    expect(row('setup.exe').textContent).toContain(
      '.exe files aren’t allowed on this site',
    )
    expect(
      within(row('setup.exe')).queryByRole('button', { name: /retry/i }),
    ).toBeNull()
    expect(
      within(row('setup.exe')).getByRole('button', {
        name: 'Remove setup.exe from the list',
      }),
    ).toBeVisible()
    expect(pendingTiles()).toHaveLength(0)
  })

  it('shows a file without a picture by its kind’s icon', async () => {
    await renderLibrary({ settings: { jobSpeed: 0.2 } })
    drop([new File(['%PDF-1.4'], 'brochure.pdf', { type: 'application/pdf' })])
    await waitFor(() => expect(row('brochure.pdf')).toBeVisible())
    expect(
      row('brochure.pdf').querySelector('svg.tabler-icon-file-type-pdf'),
    ).not.toBeNull()
  })

  it('retries a failed upload from the tray by keyboard', async () => {
    await renderLibrary({ settings: { jobSpeed: 0.2 } })
    drop([await png('broken-mock-fail.png')])
    const retry = await screen.findByRole(
      'button',
      { name: 'Retry broken-mock-fail.png' },
      { timeout: 10_000 },
    )
    expect(row('broken-mock-fail.png').textContent).toContain(
      'WordPress could not create the image sizes.',
    )
    expect(pendingTiles()).toHaveLength(1)
    retry.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(
      () => expect(tray().textContent).toContain('Done · 1 uploaded'),
      {
        timeout: 10_000,
      },
    )
    await waitFor(() => expect(pendingTiles()).toHaveLength(0))
  })

  it('lets the keyboard leave the tray past its last control', async () => {
    await renderLibrary({ settings: { jobSpeed: 0.2 } })
    drop([await png('stuck-mock-fail.png')])
    const remove = await screen.findByRole(
      'button',
      { name: 'Remove stuck-mock-fail.png from the list' },
      { timeout: 10_000 },
    )
    remove.focus()
    // Tab past the page's last control goes to the browser's own UI.
    await userEvent.keyboard('{Tab}')
    await afterFrames()
    expect(tray().contains(document.activeElement)).toBe(false)
  })

  it('holds a likely duplicate until Skip, while others upload', async () => {
    await renderLibrary({ settings: { jobSpeed: 0.2 } })
    drop([
      await png('portrait-cornelia-bu-chse-337.png'),
      await png('fresh.png'),
    ])
    const skip = await screen.findByRole('button', { name: 'Skip' })
    expect(row('portrait-cornelia-bu-chse-337.png').textContent).toContain(
      'is already in the library',
    )
    await waitFor(() =>
      expect(row('fresh.png').textContent).not.toContain('Checking'),
    )
    skip.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() =>
      expect(row('portrait-cornelia-bu-chse-337.png').textContent).toContain(
        'Skipped (already in the library)',
      ),
    )
    await waitFor(
      () => expect(tray().textContent).toContain('Done · 1 uploaded'),
      {
        timeout: 10_000,
      },
    )
    await waitFor(() => expect(pendingTiles()).toHaveLength(0))
  })

  it('stores the parallel-uploads setting under the old page’s key', async () => {
    await renderLibrary({ settings: { jobSpeed: 0.2 } })
    drop([await png('one.png')])
    await screen.findByRole('region', { name: 'Uploads' })
    const settings = within(tray()).getByRole('button', {
      name: 'Upload settings',
    })
    await userEvent.click(settings)
    expect(
      await screen.findByText('The server allows up to 8 at once'),
    ).toBeVisible()
    // Its tooltip must not hide the menu's ARIA from the button.
    expect(settings.getAttribute('aria-haspopup')).toBe('menu')
    expect(settings.getAttribute('aria-expanded')).toBe('true')
    await userEvent.click(screen.getByRole('menuitem', { name: '2 at a time' }))
    expect(localStorage.getItem(CONCURRENCY_KEY)).toBe('2')
    expect(queue.getSnapshot().concurrency).toBe(2)
    await waitFor(
      () => expect(tray().textContent).toContain('Done · 1 uploaded'),
      { timeout: 10_000 },
    )
    await waitFor(() => expect(pendingTiles()).toHaveLength(0))
  })

  it.each([
    [1280, 800],
    [834, 1194],
    [390, 844],
  ])(
    'keeps toasts above the tray at %i px, where they share a corner',
    async (width, height) => {
      await page.viewport(width, height)
      await renderLibrary({ settings: { jobSpeed: 0.05 } })
      drop([await png('stacked.png')])
      await screen.findByRole('region', { name: 'Uploads' })
      act(() => {
        toast({ message: `Something else happened at ${width}` })
      })
      const message = await screen.findByText(
        `Something else happened at ${width}`,
      )
      await waitFor(() => {
        const toastBox = message
          .closest('.mantine-Notification-root')
          ?.getBoundingClientRect()
        expect(toastBox?.bottom).toBeLessThanOrEqual(
          tray().getBoundingClientRect().top,
        )
      })
      act(() => resetUploads())
      await waitFor(() =>
        expect(
          document.documentElement.style.getPropertyValue('--mm-tray-h'),
        ).toBe(''),
      )
      await page.viewport(1280, 800)
    },
  )

  it('opens the tray and moves focus into it with Show uploads', async () => {
    await renderLibrary({ settings: { jobSpeed: 0.2 } })
    drop([await png('shown.png')])
    await screen.findByRole('region', { name: 'Uploads' })
    act(() => {
      runCommand('upload.show-tray')
    })
    await waitFor(() => expect(tray()).toHaveFocus())
    await waitFor(
      () => expect(tray().textContent).toContain('Done · 1 uploaded'),
      { timeout: 10_000 },
    )
    await waitFor(() => expect(pendingTiles()).toHaveLength(0))
  })
})

describe('the drop overlay', () => {
  it('names the destination folder and the size limit, and leaves once dragover stops', async () => {
    await renderLibrary({ search: '?folder=7' })
    const [file] = [await png('overlay.png')]
    const transfer = new DataTransfer()
    transfer.items.add(file as File)
    // A browser repeats dragover while a drag lasts; the overlay's chunk
    // loads on the first one.
    const overlay = await waitFor(() => {
      document.body.dispatchEvent(
        new DragEvent('dragover', {
          dataTransfer: transfer,
          bubbles: true,
          cancelable: true,
        }),
      )
      const shown = document.querySelector<HTMLElement>(
        '[data-mm-drop-overlay]',
      )
      expect(shown).not.toBeNull()
      return shown as HTMLElement
    })
    expect(overlay.textContent).toContain('Drop to upload to “Spring campaign”')
    expect(overlay.textContent).toContain('up to 64 MB each')
    // The drag left the window: no more dragover, no overlay a second later.
    await waitFor(
      () => expect(document.querySelector('[data-mm-drop-overlay]')).toBeNull(),
      { timeout: 3000 },
    )
  })
})

describe('the file picker', () => {
  it('opens from the Upload button and with U, limited to the site’s types', async () => {
    await renderLibrary({ settings: { jobSpeed: 0.2 } })
    const button = within(screen.getByRole('banner')).getByRole('button', {
      name: 'Upload',
    })
    await pickFiles([await png('picked.png')], () =>
      browserUserEvent.click(button),
    )
    await waitFor(() => expect(row('picked.png')).toBeVisible())
    const picker = document.querySelector<HTMLInputElement>(
      'input[data-mm-upload-picker]',
    )
    expect(picker?.accept).toMatch(/(^|,)\.jpg(,|$)/)
    await waitFor(
      () => expect(tray().textContent).toContain('Done · 1 uploaded'),
      { timeout: 10_000 },
    )
    // A done row's name reveals and focuses its tile.
    const id = queue.getSnapshot().entries[0]?.itemId as number
    await browserUserEvent.click(
      within(row('picked.png')).getByRole('button', { name: 'picked.png' }),
    )
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-mm-tile')).toBe(
        String(id),
      ),
    )

    await browserUserEvent.click(
      within(tray()).getByRole('button', { name: 'Close uploads' }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Uploads' })).toBeNull(),
    )
    await pickFiles([await png('keyed.png')], () =>
      browserUserEvent.keyboard('u'),
    )
    await waitFor(() => expect(row('keyed.png')).toBeVisible())
    await waitFor(
      () => expect(tray().textContent).toContain('Done · 1 uploaded'),
      { timeout: 10_000 },
    )
    await waitFor(() => expect(pendingTiles()).toHaveLength(0))
  })
})

describe('the parallel-uploads setting', () => {
  const BUSY: readonly UploadStatus[] = ['uploading', 'waiting', 'processing']

  function busy(): number {
    return queue
      .getSnapshot()
      .entries.filter((entry) => BUSY.includes(entry.status)).length
  }

  it('holds uploads back, and starts the rest once it is raised', async () => {
    const held = gate()
    await renderLibrary({
      settings: { jobSpeed: 0.2 },
      handlers: [
        http.post('*/api/library/upload', async () => {
          await held.held
          return undefined
        }),
      ],
    })
    act(() => queue.setConcurrency(1))
    let mostBusy = 0
    const stop = queue.subscribe(() => {
      mostBusy = Math.max(mostBusy, busy())
    })
    try {
      drop([await png('one.png'), await png('two.png'), await png('three.png')])
      await waitFor(() => expect(busy()).toBe(1))
      await waitFor(() =>
        expect(
          queue
            .getSnapshot()
            .entries.filter((entry) => entry.status === 'queued'),
        ).toHaveLength(2),
      )
      expect(mostBusy).toBe(1)

      await userEvent.click(
        within(tray()).getByRole('button', { name: 'Upload settings' }),
      )
      const menu = await screen.findByRole('menu')
      expect(menu.textContent).toContain('Parallel uploads: 1')
      await userEvent.click(
        within(menu).getByRole('menuitem', { name: '3 at a time' }),
      )
      await waitFor(() => expect(busy()).toBe(3))
      expect(localStorage.getItem(CONCURRENCY_KEY)).toBe('3')
      held.release()
      await waitFor(
        () => expect(tray().textContent).toContain('Done · 3 uploaded'),
        { timeout: 10_000 },
      )
      await waitFor(() => expect(pendingTiles()).toHaveLength(0))
    } finally {
      stop()
      held.release()
      act(() => queue.setConcurrency(3))
    }
  })
})

describe('slow processing', () => {
  it('says when processing takes long, and Cancel drops the upload and its tile', async () => {
    await renderLibrary()
    drop([await png('slow-mock-slow.png')])
    await waitFor(
      () =>
        expect(row('slow-mock-slow.png').textContent).toContain(
          'Processing · generating thumbnail sizes',
        ),
      { timeout: 5000 },
    )
    expect(pendingTiles()).toHaveLength(1)
    // The tray's clock jumps past the "still processing" point instead of
    // waiting for it; the queue and the fake keep their own clocks.
    const realNow = Date.now.bind(Date)
    const clock = vi
      .spyOn(Date, 'now')
      .mockImplementation(() => realNow() + STILL_PROCESSING_AFTER_MS + 1000)
    try {
      await waitFor(
        () =>
          expect(row('slow-mock-slow.png').textContent).toContain(
            'Still processing — busy sites can take a few minutes',
          ),
        { timeout: 3000 },
      )
    } finally {
      clock.mockRestore()
    }
    await userEvent.click(
      within(row('slow-mock-slow.png')).getByRole('button', {
        name: 'Cancel slow-mock-slow.png',
      }),
    )
    // Its only row gone, the tray goes too.
    await waitFor(() => expect(queue.getSnapshot().entries).toHaveLength(0))
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Uploads' })).toBeNull(),
    )
    await waitFor(() => expect(pendingTiles()).toHaveLength(0))
  })
})

/** The folder column's row of this folder (its count is in its text). */
function folderRow(name: RegExp): HTMLElement {
  return within(screen.getByRole('tree', { name: 'Folders' })).getByRole(
    'treeitem',
    { name },
  )
}
