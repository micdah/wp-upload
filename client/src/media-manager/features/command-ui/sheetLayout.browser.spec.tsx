import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'

// The `?` sheet's size (M4 feel review): as tall as its content up to the
// viewport less its margins, scrolling only when it doesn't fit; full screen
// on a phone.

failOnReactWarnings()
afterEach(async () => {
  cleanupLibrary()
  await page.viewport(1280, 800)
})

async function openSheetAt(width: number, height: number) {
  await page.viewport(width, height)
  await renderLibrary()
  await userEvent.keyboard('?')
  const sheet = await screen.findByRole(
    'dialog',
    { name: 'Keyboard shortcuts' },
    { timeout: 5000 },
  )
  const body = sheet.querySelector<HTMLElement>('[data-mm-sheet-body]')
  const columns = sheet.querySelector<HTMLElement>('[data-mm-sheet-columns]')
  if (!body || !columns) throw new Error('no sheet body')
  // Mantine's transition scales the content in.
  await expect
    .poll(() => getComputedStyle(sheet).transform)
    .toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/)
  return { sheet, body, columns }
}

/** What the body's content needs: its columns plus the body's padding. */
function neededHeight(body: HTMLElement, columns: HTMLElement): number {
  const style = getComputedStyle(body)
  return (
    columns.getBoundingClientRect().height +
    Number.parseFloat(style.paddingTop) +
    Number.parseFloat(style.paddingBottom)
  )
}

/** Within a pixel: layout heights are fractional, offsets are rounded. */
function expectNear(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1)
}

describe('the ? sheet’s size', () => {
  it('fits its content on a large screen, without a scrollbar', async () => {
    const { sheet, body, columns } = await openSheetAt(1920, 1200)
    // Tall enough for the content as it is today (24 px margins each side),
    // so the test doesn't depend on how many shortcuts there are.
    const others = [...sheet.children]
      .filter((part) => !part.contains(body))
      .reduce((sum, part) => sum + part.getBoundingClientRect().height, 0)
    const room = Math.ceil(others + neededHeight(body, columns) + 48 + 2)
    if (room > window.innerHeight) await page.viewport(1920, room)
    await expect.poll(() => body.scrollHeight <= body.clientHeight).toBe(true)
    expectNear(body.clientHeight, neededHeight(body, columns))
    // The dialog is no taller than its parts.
    const parts = [...sheet.children].reduce(
      (sum, part) => sum + part.getBoundingClientRect().height,
      0,
    )
    expectNear(sheet.getBoundingClientRect().height, parts)
  })

  it('scrolls inside the viewport when the screen is short', async () => {
    const { sheet, body } = await openSheetAt(1280, 520)
    expect(body.scrollHeight).toBeGreaterThan(body.clientHeight)
    const box = sheet.getBoundingClientRect()
    expect(box.top).toBeGreaterThanOrEqual(0)
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight)
  })

  it('stays full screen on a phone', async () => {
    const { sheet } = await openSheetAt(390, 844)
    const box = sheet.getBoundingClientRect()
    expect(box.height).toBe(window.innerHeight)
    expect(box.width).toBe(window.innerWidth)
  })
})
