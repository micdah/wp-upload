import type { APIRequestContext, Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { logIn } from './session.ts'
import { leaveApp, wpJson } from './wordpress.ts'

// The stack's variants (the dev mu-plugin: MEDIA_TRASH, FileBird hidden,
// FileBird's per-user mode, the app user's role), switched from a live spec.
// They are stack-wide, and each stack runs one spec file at a time, so a
// file that switches one owns its stack meanwhile; `useVariant` switches
// before each test and back to the default after it, also after a failure.
//
// The switch bumps the library rev, so the app's server re-reads the
// plugin's /info at its next rev poll (every 2 s); the helpers wait until
// the app's bootstrap reports the variant, never a fixed time.

export type Variant = {
  trash?: 'on' | 'off'
  filebird?: 'on' | 'off'
  peruser?: 'on' | 'off'
  role?: 'editor' | 'author'
}

export const DEFAULT_VARIANT: Required<Variant> = {
  trash: 'off',
  filebird: 'on',
  peruser: 'off',
  role: 'editor',
}

/** Generous: a poll is 2 s, but a loaded stack answers slowly. */
const SETTLE_MS = 45_000

type Bootstrap = {
  site: {
    trash: { enabled: boolean }
    filebird: { active: boolean; perUser: boolean } | null
    user: { caps: { editOthersPosts: boolean } }
  } | null
}

/** Switches the variant through the dev mu-plugin's route, as the app user. */
export async function setVariant(
  request: APIRequestContext,
  variant: Variant,
): Promise<void> {
  await wpJson(request, 'app', 'POST', 'wpu-dev/v1/variant', variant)
}

/** What the app's bootstrap says about each switch in `variant`. */
function reported(body: Bootstrap, variant: Variant): Variant {
  const site = body.site
  const seen: Variant = {}
  if (variant.trash) {
    seen.trash = site?.trash.enabled ? 'on' : 'off'
  }
  if (variant.filebird) {
    seen.filebird = site?.filebird?.active ? 'on' : 'off'
  }
  if (variant.peruser) {
    seen.peruser = site?.filebird?.perUser ? 'on' : 'off'
  }
  if (variant.role) {
    seen.role = site?.user.caps.editOthersPosts ? 'editor' : 'author'
  }
  return seen
}

/** Waits until the app (logged in on `page`) reports `variant`. */
export async function waitForAppVariant(
  page: Page,
  variant: Variant,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const response = await page.request.get('api/library/bootstrap')
        if (!response.ok()) {
          return null
        }
        return reported((await response.json()) as Bootstrap, variant)
      },
      {
        message: `the app reports ${JSON.stringify(variant)}`,
        timeout: SETTLE_MS,
        intervals: [250, 500, 1000],
      },
    )
    .toEqual(variant)
}

/** Switches to `variant` and waits until the app reports it. */
export async function switchVariant(
  page: Page,
  variant: Variant,
): Promise<void> {
  await setVariant(page.request, variant)
  await waitForAppVariant(page, variant)
}

/** Leaves the app, then switches back to the default variant. */
export async function restoreDefaultVariant(page: Page): Promise<void> {
  await leaveApp(page)
  await logIn(page)
  await switchVariant(page, DEFAULT_VARIANT)
}

/**
 * Runs every test of the calling file (or describe block) in `variant`,
 * logged in: switched before each test, back to the default after each,
 * whatever the test left.
 */
export function useVariant(variant: Variant): void {
  test.beforeEach(async ({ page }) => {
    await logIn(page)
    await switchVariant(page, { ...DEFAULT_VARIANT, ...variant })
  })
  test.afterEach(async ({ page }) => {
    await restoreDefaultVariant(page)
  })
}
