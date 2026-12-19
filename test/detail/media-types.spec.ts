import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'
import { appSettled, openLibrary } from '../support/settled.ts'

// Detail mode's stage for each media type WordPress serves (the `small`
// seed's mp4, mp3 and pdf): the player plays the real files, and the PDF
// links to WordPress's file and the app's download route.

function detailOf(page: Page): Locator {
  return page.getByRole('region', { name: 'Detail' })
}

function itemInUrl(page: Page): string | null {
  return new URL(page.url()).searchParams.get('item')
}

/** Opens the library filtered by `query` and detail on its first item. */
async function openDetail(page: Page, query: string): Promise<Locator> {
  await openLibrary(page, query)
  await page.locator('[data-mm-tile]').first().dblclick()
  const detail = detailOf(page)
  await expect(detail).toBeVisible()
  await expect(detail.locator('[data-mm-stage-media]')).toBeVisible()
  await appSettled(page)
  return detail
}

test.beforeEach(async ({ page }) => {
  await logIn(page)
})

test('video: play, time, scrubber and duration', async ({ page }) => {
  const detail = await openDetail(page, 'type=video')
  await expect(detail.locator('video')).toBeAttached()
  const player = detail.getByRole('group', { name: /^Player/ })
  await expect(player.getByRole('button', { name: 'Play' })).toBeVisible()
  await expect(player.getByText(/^\d+:\d\d$/).first()).toBeVisible()
  await expect(detail.getByRole('button', { name: /^Zoom/ })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
})

test('audio: a card that plays, pauses with Space and seeks', async ({
  page,
}) => {
  const detail = await openDetail(page, 'type=audio')
  const audio = detail.locator('audio')
  await expect(detail.getByRole('group', { name: /^Player/ })).toBeVisible()
  await detail.getByRole('button', { name: 'Play' }).click()
  await expect
    .poll(() => audio.evaluate((element: HTMLAudioElement) => element.paused))
    .toBe(false)
  await expect(detail.getByRole('button', { name: 'Pause' })).toBeVisible()
  // Space anywhere in detail mode (the region) pauses.
  await detail.focus()
  await page.keyboard.press(' ')
  await expect
    .poll(() => audio.evaluate((element: HTMLAudioElement) => element.paused))
    .toBe(true)
  // The scrubber's arrows seek; they don't step to another item.
  const item = itemInUrl(page)
  const seek = detail.getByRole('slider', { name: 'Seek' })
  await seek.focus()
  await page.keyboard.press('ArrowRight')
  expect(itemInUrl(page)).toBe(item)
  await expect
    .poll(() =>
      audio.evaluate((element: HTMLAudioElement) => element.currentTime),
    )
    .toBeGreaterThan(0)
})

test('PDF: a paper sheet with Open PDF and Download', async ({ page }) => {
  const detail = await openDetail(page, 'type=document')
  const stage = page.locator('[data-mm-stage]')
  await expect(stage.locator('[data-mm-stage-media]')).toBeVisible()
  await expect(stage.getByText(/^PDF( · |$)/)).toBeVisible()
  const open = stage.getByRole('link', { name: 'Open PDF' })
  await expect(open).toHaveAttribute('target', '_blank')
  await expect(stage.getByRole('link', { name: 'Download' })).toHaveAttribute(
    'href',
    /^api\/library\/items\/\d+\/download/,
  )
  await expect(detail).toBeVisible()
})
