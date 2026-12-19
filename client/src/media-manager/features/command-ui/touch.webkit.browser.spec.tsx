import { act, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { pickFiles, tap } from '../../test/input'
import {
  cleanupLibrary,
  type RenderedLibrary,
  renderLibrary,
} from '../../test/renderLibrary'
import { settled } from '../../test/settle'
import { resetUploads } from '../upload/runtime'

// The sheet and the palette on a touch tablet in WebKit (a hardware keyboard
// opens them; a finger picks), and on a phone width: one column, options at
// least 44 px tall, nothing clickable `user-select: none`, and the palette's
// field at 16 px so iOS doesn't zoom the page when it takes focus.

failOnReactWarnings()
afterEach(async () => {
  act(() => resetUploads())
  cleanupLibrary()
  await page.viewport(1194, 834)
})

function combobox(): HTMLElement | null {
  return screen.queryByRole('combobox', {
    name: 'Search actions, folders and media',
  })
}

function tray(): HTMLElement {
  return screen.getByRole('region', { name: 'Uploads' })
}

/** The library with its first tile focused by a tap, as a tablet user starts. */
async function openByTap(): Promise<RenderedLibrary> {
  const rendered = await renderLibrary()
  const [first] = screen.getAllByRole('gridcell')
  await tap(first as HTMLElement)
  await expect.poll(() => document.activeElement).toBe(first)
  return rendered
}

async function openPalette(): Promise<HTMLElement> {
  await userEvent.keyboard('{Meta>}k{/Meta}')
  const field = await waitFor(() => {
    const found = combobox()
    if (!found) throw new Error('no palette yet')
    return found
  })
  await expect.poll(() => document.activeElement).toBe(field)
  await settled()
  return field
}

async function png(name: string): Promise<File> {
  const canvas = document.createElement('canvas')
  canvas.width = 60
  canvas.height = 40
  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((result) => resolve(result as Blob), 'image/png'),
  )
  return new File([blob], name, { type: 'image/png' })
}

async function expectUploaded(name: string): Promise<void> {
  await waitFor(() => expect(tray().textContent).toContain(name))
  await waitFor(
    () => expect(tray().textContent).toContain('Done · 1 uploaded'),
    { timeout: 10_000 },
  )
  await settled()
}

it('a tap on a palette option runs it; options stay selectable for WebKit', async () => {
  const rendered = await openByTap()
  const field = await openPalette()
  expect(getComputedStyle(field).fontSize).toBe('16px')
  await userEvent.fill(field, 'larg')
  const option = await screen.findByRole('option', {
    name: /^Larger thumbnails/,
  })
  expect([
    getComputedStyle(option).userSelect,
    getComputedStyle(option).touchAction,
  ]).toEqual(['auto', 'manipulation'])
  await tap(option)
  await waitFor(() => expect(combobox()).toBeNull())
  await expect
    .poll(() => new URLSearchParams(rendered.search()).get('density'))
    .toBe('3')
  await settled()
})

// WebKit opens a file picker only inside the key's or tap's user gesture,
// so the palette runs its choice in a microtask, not a frame (dialog.ts).
it('"Upload files" from the palette opens the file picker, by Enter and by tap', async () => {
  await openByTap()
  const uploadFiles = () =>
    screen.findByRole('option', { name: /^Upload files/ })

  await userEvent.fill(await openPalette(), 'upload files')
  await waitFor(async () =>
    expect((await uploadFiles()).getAttribute('aria-selected')).toBe('true'),
  )
  await pickFiles([await png('palette-enter.png')], () =>
    userEvent.keyboard('{Enter}'),
  )
  await expectUploaded('palette-enter.png')
  // Closed now, so the next upload starts its own tray.
  await tap(within(tray()).getByRole('button', { name: 'Close uploads' }))
  await waitFor(() =>
    expect(screen.queryByRole('region', { name: 'Uploads' })).toBeNull(),
  )

  await userEvent.fill(await openPalette(), 'upload files')
  const option = await uploadFiles()
  await pickFiles([await png('palette-tap.png')], () => tap(option))
  await expectUploaded('palette-tap.png')
})

it('on a phone, the sheet is one column and the palette fills the screen', async () => {
  await page.viewport(390, 844)
  await openByTap()
  await userEvent.keyboard('?')
  const sheet = await screen.findByRole(
    'dialog',
    { name: 'Keyboard shortcuts' },
    { timeout: 5000 },
  )
  await settled()
  const body = sheet.querySelector('[data-mm-sheet-columns]') as HTMLElement
  expect(getComputedStyle(body).columnCount).toBe('1')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(sheet.isConnected).toBe(false))

  await openPalette()
  const palette = screen.getByRole('dialog', { name: 'Command palette' })
  expect(palette.getBoundingClientRect().width).toBe(390)
  const [option] = within(palette).getAllByRole('option')
  expect(option?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
})
