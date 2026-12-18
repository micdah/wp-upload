import { expect, test } from '../support/fixtures.ts'
import {
  firstStopsByLandmark,
  landmarkOrder,
  walkTabOrder,
} from '../support/focus.ts'
import {
  appSettled,
  openLibrary,
  openLibraryWithTree,
} from '../support/settled.ts'
import { openTrash } from '../support/trash.ts'
import { pickFiles, png } from '../support/upload.ts'

// Tab order on each main screen: Tab walks the page once round, in the
// order it reads (toolbar, folder column, centre, inspector), every stop
// shows a focus indicator (WCAG 2.4.7) and nothing covers it (2.4.11).
// Only the landmark order and the first stops in each are pinned, so a
// renamed button doesn't break these tests.

const DESKTOP = { width: 1280, height: 800 }
const PHONE = { width: 390, height: 844 }
/** Newest first: workspace-glen-carrie-202.jpg, an image. */
const FIRST_IMAGE = 1085

test.describe('desktop', () => {
  test.use({ viewport: DESKTOP })

  test('the grid: toolbar, folder column, filters and grid, then the inspector', async ({
    page,
  }) => {
    await openLibraryWithTree(page)
    const stops = await walkTabOrder(page)
    expect(landmarkOrder(stops)).toEqual([
      'banner',
      'complementary "Folders"',
      'main "Media"',
      'complementary "Inspector"',
    ])
    expect(firstStopsByLandmark(stops, 3)).toEqual({
      banner: [
        'searchbox "Search media"',
        'button "Sort: Newest"',
        'button "Justified layout"',
      ],
      'complementary "Folders"': [
        'button "New folder"',
        'button "Folder options"',
        'button "Hide folders"',
      ],
      'main "Media"': [
        'radio "All 93"',
        'button "Missing alt 19"',
        'button "Filter"',
      ],
      'complementary "Inspector"': [
        'button "Info"',
        'button "Edit image"',
        'button "Usage"',
      ],
    })
    // One stop for the tree and one for the grid (roving tabindex).
    expect(stops.filter((s) => s.stop.startsWith('treeitem'))).toHaveLength(1)
    expect(stops.filter((s) => s.stop.startsWith('gridcell'))).toEqual([
      {
        stop: 'gridcell "workspace-glen-carrie-202.jpg"',
        landmark: 'main "Media"',
      },
    ])
  })

  test('the folder column closed: the centre follows the toolbar', async ({
    page,
  }) => {
    await openLibrary(page)
    await page.keyboard.press('f')
    await expect(
      page.getByRole('complementary', { name: 'Folders' }),
    ).toBeHidden()
    const stops = await walkTabOrder(page)
    expect(landmarkOrder(stops)).toEqual([
      'banner',
      'main "Media"',
      'complementary "Inspector"',
    ])
  })

  test('detail: its bar, the stage and the filmstrip, then the inspector', async ({
    page,
  }) => {
    await page.goto(`./?item=${FIRST_IMAGE}`)
    const detail = page.getByRole('region', { name: 'Detail' })
    await expect(detail.getByRole('img').first()).toBeVisible({
      timeout: 20_000,
    })
    await appSettled(page)
    const stops = await walkTabOrder(page)
    // The filter bar stays; the grid behind detail is inert.
    expect(landmarkOrder(stops)).toEqual([
      'banner',
      'complementary "Folders"',
      'main "Media"',
      'region "Detail"',
      'complementary "Inspector"',
    ])
    expect(firstStopsByLandmark(stops, 6)['region "Detail"']).toEqual([
      'button "Back to grid"',
      'button "Zoom Fit"',
      'link "Download"',
      'button "More actions"',
      'button "Next item"',
      'gridcell "workspace-glen-carrie-202.jpg"',
    ])
    expect(
      stops.filter((s) => s.stop.startsWith('gridcell')).map((s) => s.stop),
    ).toEqual(['gridcell "workspace-glen-carrie-202.jpg"'])
  })

  test('the inspector with several items selected: the batch fields', async ({
    page,
  }) => {
    await openLibrary(page)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Shift+ArrowRight')
    await expect(page.getByRole('group', { name: 'Selection' })).toBeVisible()
    // The batch fields fill from both items.
    await appSettled(page)
    const stops = await walkTabOrder(page)
    const inspector = stops
      .filter((s) => s.landmark === 'complementary "Inspector"')
      .map((s) => s.stop)
    expect(inspector.slice(0, 6)).toEqual([
      'button "Info"',
      'button "Edit image"',
      'button "Usage"',
      'button "Select only workspace-glen-carrie-202.jpg"',
      'button "Select only detail-luca-zanon-525.jpg"',
      'textbox "Title"',
    ])
  })

  test('the image editor: its canvas and panel only', async ({ page }) => {
    await openLibrary(page)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('e')
    // The editor is a lazy chunk; it focuses its crop area once open.
    await expect(page.locator('[data-mm-crop]')).toBeFocused({
      timeout: 20_000,
    })
    await appSettled(page)
    const stops = await walkTabOrder(page)
    // The toolbar, the folder column and the grid are inert behind it.
    expect(landmarkOrder(stops)).toEqual([
      'region "Editing workspace-glen-carrie-202"',
      'complementary "Inspector"',
    ])
    expect(firstStopsByLandmark(stops, 3)).toMatchObject({
      'region "Editing workspace-glen-carrie-202"': [
        'button "Cancel"',
        'group "Crop area, 2392 × 1260 pixels"',
      ],
      'complementary "Inspector"': [
        'button "Info"',
        'button "Edit image"',
        'button "Usage"',
      ],
    })
  })

  test('nothing covers the focused control: the upload tray, a toast and a banner', async ({
    page,
  }) => {
    await openLibrary(page, 'mock-scenario=trash,plugin-update-available')
    // A failed upload keeps the tray open over the inspector's bottom.
    await pickFiles(page, [png('focus-order-mock-fail.png')], () =>
      page.keyboard.press('u'),
    )
    const tray = page.getByRole('region', { name: 'Uploads' })
    await expect(tray).toContainText('1 upload failed', { timeout: 10_000 })
    await expect(
      page.getByRole('region', { name: 'Plugin update' }),
    ).toBeVisible()
    const before = await walkTabOrder(page, { until: /^gridcell / })
    // An Undo toast (8 s) for the rest of the way: the focused tile goes to
    // the Trash, and focus moves on to the next tile.
    await page.keyboard.press('Delete')
    // Enter before the modal has moved focus to its button lands nowhere.
    await expect(
      page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }),
    ).toBeFocused()
    await page.keyboard.press('Enter')
    const toast = page.locator('.mantine-Notification-root').filter({
      hasText: 'Trash',
    })
    await expect(toast).toBeVisible()
    // The pointer pauses the toast's timer until Tab reaches it.
    await toast.hover()
    await expect(page.locator(':focus')).toHaveAttribute('role', 'gridcell')
    // The toasts publish the room they take, above the tray's.
    const room = (name: string) =>
      page.evaluate(
        (property) =>
          Number.parseFloat(
            document.documentElement.style.getPropertyValue(property) || '0',
          ),
        name,
      )
    await expect
      .poll(
        async () => (await room('--mm-toasts-h')) - (await room('--mm-tray-h')),
      )
      .toBeGreaterThan(20)
    const after = await walkTabOrder(page, { fromHere: true })
    expect(landmarkOrder([...before, ...after])).toEqual([
      'banner',
      'region "Plugin update"',
      'complementary "Folders"',
      'main "Media"',
      'complementary "Inspector"',
      'region "Uploads"',
      // The toasts, after everything else.
      'page',
    ])
    expect(
      after.filter((s) => s.landmark === 'page').map((s) => s.stop),
    ).toEqual(['button "Undo"', 'button "Dismiss"'])
  })

  test('the Trash: its bar, then the trashed items', async ({ page }) => {
    await openTrash(page, '&mock-scenario=trash')
    const stops = await walkTabOrder(page)
    expect(landmarkOrder(stops)).toEqual([
      'banner',
      'complementary "Folders"',
      'region "Trash"',
      'complementary "Inspector"',
    ])
    expect(firstStopsByLandmark(stops, 4)['region "Trash"']).toEqual([
      'button "Back to the library"',
      'button "Select all"',
      'button "Empty trash"',
      expect.stringMatching(/^gridcell /),
    ])
  })
})

test.describe('phone', () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true })

  test('the one-row toolbar, then the filters and the grid', async ({
    page,
  }) => {
    await openLibrary(page)
    const stops = await walkTabOrder(page)
    expect(landmarkOrder(stops)).toEqual(['banner', 'main "Media"'])
    expect(firstStopsByLandmark(stops, 4)).toEqual({
      banner: [
        'button "Search"',
        'button "Upload"',
        'button "Folders"',
        'button "More"',
      ],
      'main "Media"': [
        'radio "All 93"',
        'button "Missing alt 19"',
        'button "Filter"',
        'gridcell "workspace-glen-carrie-202.jpg"',
      ],
    })
  })
})
