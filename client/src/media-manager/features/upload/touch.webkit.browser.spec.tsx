import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { pickFiles, tap } from '../../test/input'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { settled } from '../../test/settle'
import { resetUploads } from './runtime'

// Upload on a touch tablet in WebKit: the Upload button by tap, the tray by
// tap, and pending tiles that never take focus (the tray is the keyboard
// surface), not even through their Retry.

failOnReactWarnings()
afterEach(() => {
  act(() => resetUploads())
  cleanupLibrary()
})

async function png(name: string): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = 60
  canvas.height = 40
  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((result) => resolve(result as Blob), 'image/png'),
  )
  return new File([blob], name, { type: 'image/png' })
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

function row(name: string): Promise<HTMLElement> {
  return waitFor(() => {
    const found = within(tray())
      .getAllByRole('listitem')
      .find((item) => item.textContent?.includes(name))
    if (!found) throw new Error(`no tray row for ${name}`)
    return found
  })
}

function pendingTiles(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-mm-pending]')]
}

async function expectDone(uploaded: number): Promise<void> {
  await waitFor(
    () => expect(tray().textContent).toContain(`Done · ${uploaded} uploaded`),
    { timeout: 10_000 },
  )
  await waitFor(() => expect(pendingTiles()).toHaveLength(0))
  await settled()
}

function focusInPending(): boolean {
  return Boolean(document.activeElement?.closest('[data-mm-pending]'))
}

it('the Upload button opens the picker by tap', async () => {
  await renderLibrary()
  const upload = within(screen.getByRole('banner')).getByRole('button', {
    name: 'Upload',
  })
  await pickFiles([await png('upload-tapped.png')], () => tap(upload))
  await row('upload-tapped.png')
  await expectDone(1)
})

it('the tray works by tap, and its controls stay selectable chrome', async () => {
  await renderLibrary()
  drop([await png('upload-tray-mock-slow.png')])
  await row('upload-tray-mock-slow.png')
  const collapse = within(tray()).getByRole('button', {
    name: 'Collapse uploads',
  })
  await tap(collapse)
  await waitFor(() => expect(within(tray()).queryByRole('list')).toBeNull())
  await tap(within(tray()).getByRole('button', { name: 'Expand uploads' }))
  const slow = await row('upload-tray-mock-slow.png')
  // No user-select: none on anything clickable or focusable (iPad).
  expect(
    getComputedStyle(
      within(tray()).getByRole('button', { name: 'Collapse uploads' }),
    ).userSelect,
  ).not.toBe('none')
  await tap(
    within(slow).getByRole('button', {
      name: 'Cancel upload-tray-mock-slow.png',
    }),
  )
  await waitFor(() => expect(pendingTiles()).toHaveLength(0))
  await settled()
})

it('pending tiles never take focus, not even through their Retry', async () => {
  await renderLibrary()
  drop([await png('upload-touch-mock-fail.png')])
  const tile = await waitFor(() => {
    const [found] = pendingTiles()
    if (!found) throw new Error('no pending tile')
    return found
  })
  await tap(tile)
  expect(focusInPending()).toBe(false)
  // Outside the accessibility tree (aria-hidden): the tray is its keyboard path.
  const retry = await waitFor(
    () => {
      const found = tile.querySelector<HTMLElement>(
        'button[aria-label="Retry upload"]',
      )
      if (!found?.checkVisibility()) throw new Error('no Retry yet')
      return found
    },
    { timeout: 10_000 },
  )
  await tap(retry)
  expect(focusInPending()).toBe(false)
  await expectDone(1)
})
