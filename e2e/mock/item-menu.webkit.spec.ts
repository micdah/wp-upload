import { devices, type Locator, type Page } from '@playwright/test'
import { expect, test } from '../support/fixtures.ts'

// The item menu on an iPad profile in WebKit, against the mock build like
// grid-touch.webkit.spec.ts (and for the same reasons it accepts the
// proxy's certificate). A right button click, which is what a two-finger
// trackpad click sends, opens the menu; on an unselected tile it acts on that
// tile and leaves the selection alone.

test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

const { defaultBrowserType: _ignored, ...iPad } =
  devices['iPad Pro 11 landscape']
test.use(iPad)

function tiles(page: Page): Locator {
  return page.getByRole('grid', { name: 'Media' }).getByRole('gridcell')
}

function selected(page: Page): Locator {
  return page.locator('[data-mm-tile][aria-selected="true"]')
}

async function openLibrary(page: Page): Promise<void> {
  await page.goto('./')
  await expect(tiles(page).first()).toBeVisible({ timeout: 20_000 })
  // A tile is labelled "Loading" until its chunk has hydrated.
  await expect(tiles(page).nth(3)).not.toHaveAttribute('aria-label', 'Loading')
}

test('a right button click opens the item menu and keeps the selection', async ({
  page,
}) => {
  await openLibrary(page)
  // Two selected by keys: X, then Shift+→.
  await tiles(page).nth(0).click()
  await page.keyboard.press('x')
  await page.keyboard.press('Shift+ArrowRight')
  await expect(selected(page)).toHaveCount(2)

  const other = tiles(page).nth(3)
  const name = await other.getAttribute('aria-label')
  await other.click({ button: 'right' })
  const menu = page.getByRole('menu', { name: `Item ${name}` })
  await expect(menu).toBeVisible()
  await expect(other).toHaveAttribute('data-focused', '')
  await expect(selected(page)).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(other).toBeFocused()
  await expect(selected(page)).toHaveCount(2)

  // On a selected tile it acts on the selection.
  await tiles(page).nth(1).click({ button: 'right' })
  await expect(page.getByRole('menu', { name: '2 items' })).toBeVisible()
  await expect(selected(page)).toHaveCount(2)
})

test('a right button click on a filmstrip cell opens its menu and moves nothing', async ({
  page,
}) => {
  await openLibrary(page)
  await tiles(page).nth(1).click()
  await page.keyboard.press('Enter')
  const detail = page.getByRole('region', { name: 'Detail' })
  await expect(detail).toBeVisible({ timeout: 20_000 })
  const stage = new URL(page.url()).searchParams.get('item')
  const strip = page.getByRole('grid', { name: 'Filmstrip' })
  const other = strip.locator('[data-mm-film]:not([aria-current])').first()
  await expect(other).not.toHaveAttribute('aria-label', 'Loading')
  const id = await other.getAttribute('data-mm-film')
  await other.click({ button: 'right' })
  const menu = page.getByRole('menu', { name: /^Item / })
  await expect(menu).toBeVisible()
  // The stage's rows: no Open or Quick look.
  await expect(
    menu.getByRole('menuitem', { name: /^Edit details/ }),
  ).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /^Quick look/ })).toHaveCount(
    0,
  )
  expect(new URL(page.url()).searchParams.get('item')).toBe(stage)
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(detail).toBeVisible()
  expect(new URL(page.url()).searchParams.get('item')).toBe(stage)
  expect(id).not.toBe(stage)
})
