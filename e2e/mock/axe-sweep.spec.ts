import type { Page, TestInfo } from '@playwright/test'
import { expectNoAxeViolationsInBothSchemes } from '../support/axe.ts'
import {
  canvas,
  openEditorOn,
  panelButton,
  saveButton,
} from '../support/editor.ts'
import { expect, test } from '../support/fixtures.ts'
import { openLibrary, openLibraryWithTree } from '../support/settled.ts'
import {
  banner,
  checkStatus,
  liveRegion,
  pollRevNow,
  scenarioUrl,
  screenTitle,
} from '../support/system.ts'
import {
  cancelButton,
  confirmDialog,
  ctrlClick,
  idOf,
  inspector,
  mediaTiles,
  openTrash,
  selectionBar,
  tileById,
  toast,
  trashTiles,
  trashView,
  usageNotice,
} from '../support/trash.ts'
import { dropFiles, png, tray, trayRow } from '../support/upload.ts'

// Axe in both colour schemes on the screens and states whose behaviour is
// tested in the client's browser specs against the same fake library. One
// test per screen group, each reaching its states
// as cheaply as it can: scenario URLs, the mock's window hooks and the
// keyboard. The few steps only a real browser checks ride along (real key
// events, the offline banner over the cached grid, "Restored 2 items").

const AXE_EXCLUDE = ['[data-mock-devtools]']
/** Explicit: the scenario is remembered for the tab (sessionStorage). */
const TRASH_OFF = '&mock-scenario=normal'
const TRASH_ON = '&mock-scenario=trash'
const PRESS_KIT = '&folder=15'
/** Newest first: 1085 (used nowhere), 1084 (used in 3 posts). */
const UNUSED = 1085
const USED = 1084
/** portrait-cornelia-bu-chse-337.jpg, used in two places. */
const PORTRAIT = 1003
/** Edited in place before: restorable. */
const EDITED = 1009
const FAST_JOBS = '&mock-job-speed=0.1'

// Offline, the app's requests answer 502 and the browser logs each one.
const FAILED_REQUESTS = [
  /Failed to load resource: the server responded with a status of 502/,
]

async function axe(page: Page, testInfo: TestInfo): Promise<void> {
  await expectNoAxeViolationsInBothSchemes(page, testInfo, {
    exclude: AXE_EXCLUDE,
  })
}

type MockWindow = {
  __wpuMock?: { goOffline(): void }
  __wpuMockSystem?: { rejectAppPassword(rejected: boolean): void }
  wpuMockEditor?: { failNext(fault: string, route: string): void }
}

test('system screens: onboarding, the plugin states, WordPress unreachable, the rejected app password', async ({
  page,
}, testInfo) => {
  await page.goto(scenarioUrl('no-plugin'))
  await expect(screenTitle(page)).toHaveText(
    'Install the companion plugin to use the media manager',
  )
  await axe(page, testInfo)
  const check = page.getByRole('button', { name: 'Check again' })
  await check.click()
  await expect(checkStatus(page)).toHaveText(/still not found/)
  await expect(check).toBeFocused()
  await axe(page, testInfo)

  for (const [scenario, title] of [
    ['plugin-outdated', 'Update the companion plugin'],
    ['plugin-too-new', 'Update this app'],
    ['plugin-forbidden', 'This app needs a WordPress Editor account'],
    ['wp-unreachable', 'WordPress is unreachable'],
    ['wp-auth-failed', 'WordPress rejected the app password'],
  ] as const) {
    await page.goto(scenarioUrl(scenario))
    await expect(screenTitle(page)).toHaveText(title)
    await axe(page, testInfo)
  }
})

test.describe('banners', () => {
  test.use({ allowedConsoleErrors: FAILED_REQUESTS })

  test('offline, the update notice with its change list and Author, stacked; the cached grid keeps working', async ({
    page,
  }, testInfo) => {
    // With the folder tree loaded, going offline is one failed probe.
    await openLibraryWithTree(
      page,
      scenarioUrl('author,plugin-update-available'),
    )
    const update = banner(page, 'Plugin update')
    const toggle = update.getByRole('button', { name: 'What’s new' })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await page.evaluate(() => (window as MockWindow).__wpuMock?.goOffline())
    await pollRevNow(page)
    const offline = banner(page, 'Connection problem')
    await expect(offline).toContainText('Can’t reach WordPress.')
    await expect(banner(page, 'Your access')).toBeVisible()
    await axe(page, testInfo)

    await offline.getByRole('button', { name: 'Retry now' }).click()
    await expect(liveRegion(page)).toHaveText('Still offline')
    await expect(mediaTiles(page).first()).toBeVisible()
  })

  test('an older plugin’s notice and a rejected app password mid-session', async ({
    page,
  }, testInfo) => {
    await openLibraryWithTree(page, scenarioUrl('no-facets-controls'))
    await expect(banner(page, 'Plugin update')).toContainText(
      'The companion plugin lacks features this app can use',
    )
    await page.evaluate(() =>
      (window as MockWindow).__wpuMockSystem?.rejectAppPassword(true),
    )
    await pollRevNow(page)
    await expect(banner(page, 'Connection problem')).toContainText(
      'WordPress rejected the app password.',
    )
    await axe(page, testInfo)
  })
})

test('Trash on: the Delete menu, its confirm, the toasts and Undo; real Backspace keys', async ({
  page,
}, testInfo) => {
  await openLibrary(page, `${PRESS_KIT}${TRASH_ON}`)
  const [first, second] = [mediaTiles(page).nth(0), mediaTiles(page).nth(1)]
  const ids = [await idOf(first), await idOf(second)]
  await ctrlClick([first, second])
  await selectionBar(page).getByRole('button', { name: 'Delete' }).click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem')).toHaveText([
    /^Move to Trash(Del|⌫)$/,
    'Remove from “Press kit”',
  ])
  await axe(page, testInfo)
  await menu.getByRole('menuitem', { name: 'Move to Trash' }).click()
  const dialog = confirmDialog(page)
  await expect(
    dialog.getByRole('heading', { name: 'Move 2 items to Trash?' }),
  ).toBeVisible()
  await expect(
    dialog.getByRole('button', { name: 'Move to Trash' }),
  ).toBeFocused()
  await axe(page, testInfo)
  await page.keyboard.press('Enter')
  const moved = toast(page, 'Moved 2 items to Trash')
  await moved.getByRole('button', { name: 'Undo' }).click()
  await expect(toast(page, 'Restored 2 items')).toBeVisible()
  for (const id of ids) {
    await expect(tileById(page, id)).toBeVisible()
  }

  // Backspace asks with the small confirm; focus moves on after the move.
  const [one, next] = ids as [number, number]
  await tileById(page, one).click()
  // The Undo selected the restored items; Esc clears them.
  await page.keyboard.press('Escape')
  await expect(
    page.getByRole('grid', { name: 'Media' }).locator('[aria-selected="true"]'),
  ).toHaveCount(0)
  await page.keyboard.press('Backspace')
  await expect(
    dialog.getByRole('heading', { name: /^Move “.+” to Trash\?$/ }),
  ).toBeVisible()
  // The modal moves focus to its button after it shows: Enter before that
  // lands nowhere.
  await expect(
    dialog.getByRole('button', { name: 'Move to Trash' }),
  ).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(toast(page, /^Moved “.+” to Trash/)).toBeVisible()
  await expect(tileById(page, one)).toHaveCount(0)
  await expect(tileById(page, next)).toBeFocused()
  await axe(page, testInfo)

  await page.keyboard.press('Shift+Backspace')
  await expect(
    dialog.getByRole('heading', { name: /^Delete “.+” permanently\?$/ }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('Trash off: the permanent-delete confirms and the download toast', async ({
  page,
}, testInfo) => {
  await openLibrary(page, TRASH_OFF)
  const dialog = confirmDialog(page)
  await tileById(page, USED).click()
  await page.keyboard.press('Shift+Delete')
  await expect(dialog.getByTestId('delete-confirm')).toContainText(
    'This site has no media trash, so this can’t be undone.',
  )
  expect(await usageNotice(dialog)).toMatch(/^Used in \d+ places\./)
  await axe(page, testInfo)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // From 25 items, the count must be typed.
  await page.keyboard.press('ControlOrMeta+a')
  await expect(selectionBar(page)).toBeVisible()
  await page.keyboard.press('Shift+Delete')
  await expect(dialog.getByRole('textbox', { name: /^Type \d+/ })).toBeFocused()
  await usageNotice(dialog)
  await axe(page, testInfo)
  await cancelButton(dialog).click()
  await expect(dialog).toBeHidden()

  // A fresh page: no selection, and no toast left under a later check.
  await openLibrary(page, TRASH_OFF)
  await tileById(page, UNUSED).click()
  const download = page.waitForEvent('download')
  await inspector(page)
    .getByTestId('item-actions')
    .getByRole('button', { name: 'Download' })
    .click()
  await expect(
    toast(page, /^Downloading “[^”]+\.jpg” · \d+(\.\d)? MB$/),
  ).toBeVisible()
  await download
  await axe(page, testInfo)
})

test('the Trash view: the list, a selection, the read-only batch inspector, its confirms and the empty Trash', async ({
  page,
}, testInfo) => {
  await openTrash(page, TRASH_ON)
  const view = trashView(page)
  await expect(trashTiles(page)).toHaveCount(2)
  await axe(page, testInfo)

  const [first, second] = [trashTiles(page).nth(0), trashTiles(page).nth(1)]
  await ctrlClick([first])
  await expect(view.getByText('1 selected')).toBeVisible()
  await axe(page, testInfo)
  await ctrlClick([second])
  await expect(inspector(page).getByTestId('trash-notice')).toHaveText(
    'In the Trash. Restore them to edit them.',
  )
  await axe(page, testInfo)
  await page.keyboard.press('Escape')
  await expect(view.getByText('2 items')).toBeVisible()

  const dialog = confirmDialog(page)
  await ctrlClick([first])
  await view.getByRole('button', { name: 'Delete permanently' }).click()
  await expect(dialog.getByTestId('delete-confirm')).toContainText(
    'It’s removed from the server with all its sizes.',
  )
  await usageNotice(dialog)
  await axe(page, testInfo)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  await view.getByRole('button', { name: 'Empty trash' }).click()
  await expect(
    dialog.getByRole('heading', {
      name: 'Delete all 2 items in the Trash permanently?',
    }),
  ).toBeVisible()
  await usageNotice(dialog)
  await axe(page, testInfo)
  await dialog.getByRole('button', { name: 'Delete permanently' }).click()
  await expect(view.getByText('Trash is empty')).toBeVisible()
  await axe(page, testInfo)
})

test('the ? sheet and the palette, with media results', async ({
  page,
}, testInfo) => {
  await openLibrary(page, '&type=video')
  await mediaTiles(page).first().click()
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(sheet.getByRole('heading', { name: 'Mouse' })).toBeVisible()
  await axe(page, testInfo)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()

  await page.keyboard.press('ControlOrMeta+k')
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  const input = palette.getByRole('combobox', {
    name: 'Search actions, folders and media',
  })
  await expect(input).toBeFocused()
  await expect(palette.getByRole('option').first()).toBeVisible()
  await axe(page, testInfo)
  // A PDF the type filter hides.
  await input.fill('annual report')
  await expect(
    palette.getByRole('option', { name: /^annual.report/i }),
  ).toBeVisible({ timeout: 10_000 })
  await expect(palette.getByText('Media', { exact: true })).toBeVisible()
  await axe(page, testInfo)
})

test('folder scenarios: per-user mode and no FileBird', async ({
  page,
}, testInfo) => {
  await openLibrary(page, '&mock-scenario=per-user')
  await expect(
    page.getByText('Per-user folders aren’t supported'),
  ).toBeVisible()
  await axe(page, testInfo)

  await openLibrary(page, '&mock-scenario=no-filebird')
  await expect(page.getByRole('tree', { name: 'Folders' })).toHaveCount(0)
  await axe(page, testInfo)
})

test('image editor: the changed-elsewhere card, with focus on Start over', async ({
  page,
}, testInfo) => {
  await openLibrary(page, `&q=portrait-cornelia${FAST_JOBS}`)
  await openEditorOn(page, PORTRAIT)
  await page.evaluate(() =>
    (window as MockWindow).wpuMockEditor?.failNext('stale', 'edit'),
  )
  await panelButton(page, 'Rotate left').click()
  await saveButton(page).click()
  await expect(
    canvas(page).getByText('The image changed elsewhere'),
  ).toBeVisible({ timeout: 15_000 })
  await expect(
    canvas(page).getByRole('button', { name: 'Start over' }),
  ).toBeFocused()
  await axe(page, testInfo)
})

// A test of its own: the open Edit tab persists across loads (panels), so a
// second openEditorOn in the same context would close it with `e`.
test('image editor: the Restore original confirm', async ({
  page,
}, testInfo) => {
  await openLibrary(page, `&q=travel-fre-sonneveld${FAST_JOBS}`)
  await openEditorOn(page, EDITED)
  await panelButton(page, 'Restore original').click()
  await expect(
    page.getByRole('dialog', { name: 'Restore the original image?' }),
  ).toBeVisible()
  await axe(page, testInfo)
})

test('upload: a failed upload in the tray', async ({ page }, testInfo) => {
  await openLibrary(page)
  await dropFiles(page, [png('upload-mock-fail.png')])
  await expect(
    trayRow(page, 'upload-mock-fail.png').getByRole('button', {
      name: 'Retry upload-mock-fail.png',
    }),
  ).toBeVisible({ timeout: 10_000 })
  await expect(tray(page)).toContainText('1 upload failed')
  await axe(page, testInfo)
})
