import type { Page } from '@playwright/test'
import { stack } from '../support/env.ts'
import { expect, test } from '../support/fixtures.ts'
import { logIn } from '../support/session.ts'
import { appSettled, openLibrary } from '../support/settled.ts'

// The app's own login (the session cookie) against the production image: the login form, a
// wrong password, and logging out from the account menu.

// Logged out, `GET session` and a wrong password answer 401, which the browser logs.
test.use({
  allowedConsoleErrors: [
    /Failed to load resource: the server responded with a status of 401/,
  ],
})

function loginHeading(page: Page) {
  return page.getByRole('heading', { level: 1, name: 'Log in' })
}

function username(page: Page) {
  return page.getByRole('textbox', { name: 'Username' })
}

function password(page: Page) {
  return page.getByRole('textbox', { name: 'Password', exact: true })
}

async function openLoginForm(page: Page): Promise<void> {
  await page.goto('./')
  await expect(loginHeading(page)).toBeVisible({ timeout: 20_000 })
  await expect(username(page)).toBeFocused()
  await appSettled(page)
}

/** Types the credentials from the focused Username field and submits with Enter. */
async function submitLogin(page: Page, secret: string): Promise<void> {
  await page.keyboard.type(stack.loginUser)
  await page.keyboard.press('Tab')
  await expect(password(page)).toBeFocused()
  await page.keyboard.type(secret)
  await page.keyboard.press('Enter')
}

async function expectLibrary(page: Page): Promise<void> {
  await expect(page.getByRole('gridcell').first()).toBeVisible({
    timeout: 20_000,
  })
  await expect(loginHeading(page)).toHaveCount(0)
  await appSettled(page)
}

test('the login form opens the library', async ({ page }) => {
  await openLoginForm(page)
  await submitLogin(page, stack.loginPassword)
  await expectLibrary(page)

  // The session cookie holds across a reload.
  await page.reload()
  await expectLibrary(page)
})

test('a wrong password shows the error and keeps the form', async ({
  page,
}) => {
  await openLoginForm(page)
  await submitLogin(page, 'not-the-password')

  // An alert, so screen readers speak it.
  await expect(page.getByRole('alert')).toHaveText(
    'Wrong username or password.',
  )
  await expect(loginHeading(page)).toBeVisible()
  await expect(username(page)).toHaveValue(stack.loginUser)
  await expect(page.getByRole('gridcell')).toHaveCount(0)

  // Retyping the password logs in, which also clears the failure the lockout counts.
  await password(page).fill(stack.loginPassword)
  await password(page).press('Enter')
  await expectLibrary(page)
})

test('logging out from the account menu returns to the login form', async ({
  page,
}) => {
  await logIn(page)
  await openLibrary(page)

  await page.getByRole('button', { name: 'Account' }).focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  // The menu takes keys once its focus trap has moved focus into it, a moment after it shows.
  await expect
    .poll(() =>
      menu.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true)
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem', { name: 'Log out' })).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(loginHeading(page)).toBeVisible({ timeout: 10_000 })
  await expect(username(page)).toBeFocused()
  await expect(page.getByRole('gridcell')).toHaveCount(0)

  // The cookie is gone: a reload stays logged out.
  await page.reload()
  await expect(loginHeading(page)).toBeVisible({ timeout: 20_000 })
  await appSettled(page)
})
