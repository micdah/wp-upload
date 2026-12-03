import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { coreStore } from '../../core/state'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'

// The editor's canvas in B6's layouts (M4 integration): the chrome around it
// fades and goes inert, the canvas covers the filter bar (D87), the
// inspector stays usable without a scrim, and below 900 px the canvas
// leaves the sheet its room. The page never scrolls.

failOnReactWarnings()

afterEach(async () => {
  cleanupLibrary()
  act(() => coreStore.setState({ compactInspectorOpen: false }))
  await page.viewport(1280, 800)
})

const ID = 1003

async function openEditorAt(width: number, height: number) {
  await page.viewport(width, height)
  await renderLibrary()
  act(() => {
    const core = coreStore.getState()
    core.setPanels({ inspectorOpen: true, inspectorTab: 'info' })
    core.selectOnly(ID)
  })
  act(() => coreStore.getState().selectInspectorTab('edit'))
  return screen.findByRole('region', { name: /^Editing / })
}

function app(): HTMLElement {
  return document.querySelector('[data-mm-app]') as HTMLElement
}

function inspector(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Inspector' })
}

/** The filter bar's wrapper in the centre column. */
function filterBar(): HTMLElement {
  const filters = screen
    .getByRole('main', { name: 'Media' })
    .querySelector(':scope > div')
  expect(filters).not.toBeNull()
  return filters as HTMLElement
}

describe('the canvas at every width', () => {
  it.each([
    ['desktop', 1280, 800, 'wide'],
    ['small laptop', 1024, 768, 'medium'],
    ['tablet', 834, 1194, 'narrow'],
    ['phone', 390, 844, 'phone'],
  ])(
    'on a %s: inert chrome, no scrim, the filter bar covered, room for the inspector',
    async (_name, width, height, viewport) => {
      const canvas = await openEditorAt(width, height)
      await waitFor(() => expect(app().dataset.viewport).toBe(viewport))
      expect(app().dataset.overlay).toBe('editor')
      expect(app().dataset.inspector).toBe('open')

      // The canvas and the inspector work together: neither is inert, no scrim.
      expect(canvas.closest('[inert]')).toBeNull()
      expect(inspector().closest('[inert]')).toBeNull()
      expect(document.querySelector('[class*="scrim"]')).toBeNull()
      // The chrome around them fades and goes inert.
      const toolbar = app().querySelector(':scope > header')
      expect(toolbar).not.toBeNull()
      expect(toolbar?.closest('[inert]')).not.toBeNull()
      expect(filterBar().inert).toBe(true)

      await waitFor(() => {
        const box = canvas.getBoundingClientRect()
        const sheet = inspector().getBoundingClientRect()
        const filters = filterBar().getBoundingClientRect()
        // The canvas covers the filter bar: from its top, across its width
        // (up to the sheet, which covers the rest below 900 px).
        expect(box.top).toBeLessThanOrEqual(filters.top + 1)
        expect(box.left).toBeLessThanOrEqual(filters.left + 1)
        if (viewport === 'phone') {
          expect(box.right).toBeGreaterThanOrEqual(filters.right - 1)
          // The bottom 72 dvh are the sheet's.
          expect(box.bottom).toBeLessThanOrEqual(sheet.top + 1)
          expect(box.bottom).toBeGreaterThanOrEqual(sheet.top - 1)
        } else if (viewport === 'narrow') {
          // It ends where the sheet starts (360 px on the right).
          expect(box.right).toBeLessThanOrEqual(sheet.left + 1)
          expect(box.right).toBeGreaterThanOrEqual(sheet.left - 1)
          expect(sheet.width).toBe(360)
        } else {
          expect(box.right).toBeGreaterThanOrEqual(filters.right - 1)
          expect(box.right).toBeLessThanOrEqual(sheet.left + 1)
        }
      })
      // The page never scrolls.
      const root = document.scrollingElement as HTMLElement
      expect(root.scrollHeight).toBeLessThanOrEqual(root.clientHeight)
      expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
    },
  )
})
