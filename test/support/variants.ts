import type { APIRequestContext, Page } from '@playwright/test'
import { expect, test } from './fixtures.ts'
import { logIn } from './session.ts'
import { leaveApp, wpJson } from './wordpress.ts'

// The stack's variants (the dev mu-plugin: MEDIA_TRASH, FileBird hidden,
// FileBird's per-user mode, Visual Portfolio hidden, the app user's role).
// They are stack-wide, and the suite runs one test at a time, so a test that
// switches one owns the stack meanwhile; `useVariant` switches before each
// test and back to the default after it, also after a failure.
//
// The switch bumps the library rev, so the app's server re-reads the
// plugin's /info at its next rev poll (every 2 s); the helpers wait until
// the app's bootstrap reports the variant, never a fixed time.

export type Variant = {
  trash?: 'on' | 'off'
  filebird?: 'on' | 'off'
  peruser?: 'on' | 'off'
  vp?: 'on' | 'off'
  role?: 'editor' | 'author'
}

export const DEFAULT_VARIANT: Required<Variant> = {
  trash: 'off',
  filebird: 'on',
  peruser: 'off',
  vp: 'on',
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

/** The switches the app's bootstrap reports (not `vp`). */
function reportable(variant: Variant): Variant {
  const { vp: _vp, ...rest } = variant
  return rest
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

/** Waits until the app (logged in on `request`) reports `variant`. */
export async function waitForAppVariant(
  request: APIRequestContext,
  variant: Variant,
): Promise<void> {
  const expected = reportable(variant)
  await expect
    .poll(
      async () => {
        const response = await request.get('api/library/bootstrap')
        if (!response.ok()) {
          return null
        }
        return reported((await response.json()) as Bootstrap, expected)
      },
      {
        message: `the app reports ${JSON.stringify(expected)}`,
        timeout: SETTLE_MS,
        intervals: [250, 500, 1000],
      },
    )
    .toEqual(expected)
}

/** Switches to `variant` and waits until the app (logged in on `request`) reports it. */
export async function switchVariantFor(
  request: APIRequestContext,
  variant: Variant,
): Promise<void> {
  await setVariant(request, variant)
  await waitForAppVariant(request, variant)
}

/** Switches to `variant` and waits until the page's app reports it. */
export async function switchVariant(
  page: Page,
  variant: Variant,
): Promise<void> {
  await switchVariantFor(page.request, variant)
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
