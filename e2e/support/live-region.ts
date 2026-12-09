import type { Page } from '@playwright/test'
import { expect } from './fixtures.ts'

// What the app's one polite live region says, in order: a screen reader
// speaks each new text. Record from the first navigation:
//
//   await recordAnnouncements(page)
//   await page.goto('./')
//   …
//   await expectAnnounced(page, 'All 93 items selected')

type AnnouncementWindow = { __announcements?: string[] }

export async function recordAnnouncements(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const spoken: string[] = []
    ;(window as unknown as AnnouncementWindow).__announcements = spoken
    let last = ''
    const read = () => {
      const region = document.querySelector('[data-mm-live-region]')
      const text = region?.textContent?.trim() ?? ''
      // The region empties itself before each message, so a repeat counts.
      if (text !== last) {
        last = text
        if (text) spoken.push(text)
      }
    }
    new MutationObserver(read).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    })
  })
}

export function announcements(page: Page): Promise<string[]> {
  return page.evaluate(
    () => (window as unknown as AnnouncementWindow).__announcements ?? [],
  )
}

/** Waits until the region has said `message` (since the page loaded). */
export async function expectAnnounced(
  page: Page,
  message: string | RegExp,
  timeout = 5000,
): Promise<void> {
  const matches = (text: string) =>
    typeof message === 'string' ? text === message : message.test(text)
  try {
    await expect
      .poll(async () => (await announcements(page)).some(matches), { timeout })
      .toBe(true)
  } catch {
    const spoken = await announcements(page)
    expect(spoken, `announced ${String(message)}`).toContainEqual(
      String(message),
    )
  }
}

/** Forgets what was said so far, so the next check sees only new messages. */
export async function clearAnnouncements(page: Page): Promise<void> {
  await page.evaluate(() => {
    const spoken = (window as unknown as AnnouncementWindow).__announcements
    spoken?.splice(0, spoken.length)
  })
}
