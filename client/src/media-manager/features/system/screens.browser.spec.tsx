import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { bootstrapPluginMissing } from '../../../../../shared/fixtures/bootstrap'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { cleanupLibrary, renderLibrary } from '../../test/renderLibrary'
import { gate } from '../../test/settle'

// The blocking plugin states over the mock backend: the onboarding
// (`missing`) and the `outdated`, `too-new` and `forbidden` screens, with
// focus on the title and Check again.

failOnReactWarnings()
afterEach(cleanupLibrary)

const ZIP_URL = 'api/library/plugin/download'

function liveRegion(): HTMLElement {
  const region = document.querySelector<HTMLElement>('[data-mm-live-region]')
  if (!region) {
    throw new Error('no live region')
  }
  return region
}

async function heading(name: string | RegExp): Promise<HTMLElement> {
  return screen.findByRole('heading', { level: 1, name }, { timeout: 5000 })
}

describe('onboarding (plugin missing)', () => {
  it('explains the plugin, offers the zip and three steps, and takes focus', async () => {
    await renderLibrary({ scenario: 'no-plugin', waitForGrid: false })
    const title = await heading(
      'Install the companion plugin to use the media manager',
    )
    await waitFor(() => expect(document.activeElement).toBe(title))
    const main = screen.getByRole('main', { name: title.textContent ?? '' })
    expect(main.hasAttribute('data-mm-keymap-suspended')).toBe(true)
    expect(
      within(main).getByText(
        /The companion plugin was not found on the WordPress site\./,
      ),
    ).toBeTruthy()

    const adds = within(main).getByRole('list', {
      name: 'What the plugin adds',
    })
    expect(
      within(adds)
        .getAllByRole('listitem')
        .map((item) => item.querySelector('strong')?.textContent),
    ).toEqual([
      'Folders',
      'Where it’s used',
      'Trash and restore',
      'Regenerate and replace',
    ])
    const steps = within(main).getByRole('list', { name: 'How to install it' })
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((item) => item.querySelector('strong')?.textContent),
    ).toEqual(['Download the plugin', 'Install it in WordPress', 'Check again'])
    expect(within(steps).getByText('wp-content/mu-plugins/')).toBeTruthy()
    expect(within(steps).getByText(/needs an Administrator/)).toBeTruthy()

    // The zip is a relative URL, and the only link.
    const links = within(main).getAllByRole('link')
    expect(links).toHaveLength(1)
    expect(links[0]?.textContent).toBe('Download plugin 1.0.0')
    expect(links[0]?.getAttribute('href')).toBe(ZIP_URL)
    expect(links[0]?.hasAttribute('download')).toBe(true)
  })

  it('Check again says when it checked and that the plugin is still missing', async () => {
    // The first bootstrap answers at once; Check again's waits for release.
    const check = gate()
    let requests = 0
    await renderLibrary({
      scenario: 'no-plugin',
      waitForGrid: false,
      handlers: [
        http.get('*/api/library/bootstrap', async () => {
          requests += 1
          if (requests > 1) {
            await check.held
          }
          return HttpResponse.json(bootstrapPluginMissing)
        }),
      ],
    })
    await heading(/Install the companion plugin/)
    const user = userEvent.setup()
    const button = screen.getByRole('button', { name: 'Check again' })
    await user.click(button)
    expect(button.textContent).toBe('Checking…')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button)
    check.release()
    await waitFor(() => expect(button.textContent).toBe('Check again'))
    const status = document.querySelector('[data-mm-check-status]')
    expect(status?.textContent).toMatch(
      /^Checked at \d\d:\d\d · still not found\. Is it in mu-plugins, or activated\?$/,
    )
    await waitFor(() =>
      expect(liveRegion().textContent).toBe(status?.textContent),
    )
    expect(document.activeElement).toBe(button)
  })

  it('opens the app once Check again finds the plugin', async () => {
    const { mock } = await renderLibrary({
      scenario: 'no-plugin',
      waitForGrid: false,
    })
    await heading(/Install the companion plugin/)
    mock.settings.plugin = 'ok'
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(
      (await screen.findAllByRole('gridcell', {}, { timeout: 5000 })).length,
    ).toBeGreaterThan(0)
    expect(
      screen.queryByRole('heading', { name: /companion plugin/ }),
    ).toBeNull()
  })

  it('without a bundled zip, says where the plugin comes from', async () => {
    await renderLibrary({
      scenario: 'no-plugin',
      waitForGrid: false,
      handlers: [
        http.get('*/api/library/bootstrap', () =>
          HttpResponse.json({
            ...bootstrapPluginMissing,
            plugin: { ...bootstrapPluginMissing.plugin, bundled: null },
          }),
        ),
      ],
    })
    await heading(/Install the companion plugin/)
    expect(screen.queryByRole('link')).toBeNull()
    expect(
      screen.getByText(/This build of the app has no plugin zip/),
    ).toBeTruthy()
    expect(screen.getByText('npm run build -w plugin')).toBeTruthy()
  })
})

describe('plugin-state screens', () => {
  it('outdated: the versions, the zip, the change list and Check again', async () => {
    await renderLibrary({ scenario: 'plugin-outdated', waitForGrid: false })
    const title = await heading('Update the companion plugin')
    await waitFor(() => expect(document.activeElement).toBe(title))
    const main = screen.getByRole('main')
    expect(main.textContent).toContain('API 1.2 or newer')
    expect(main.textContent).toContain('version 1.0.3 (API 1.1)')
    expect(
      within(main).getByText(
        'The companion plugin is version 1.0.3; this app needs API 1.2 or newer.',
      ),
    ).toBeTruthy()
    const link = within(main).getByRole('link', {
      name: 'Download plugin 1.1.0',
    })
    expect(link.getAttribute('href')).toBe(ZIP_URL)
    const changes = within(main).getByRole('region', { name: 'What’s new' })
    expect(within(changes).getByText(/1\.1\.0/)).toBeTruthy()
    expect(
      within(changes).getByText(
        'Fixes a permission check on folder assignment (security).',
      ),
    ).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await waitFor(() =>
      expect(
        document.querySelector('[data-mm-check-status]')?.textContent,
      ).toMatch(/^Checked at \d\d:\d\d · still version 1\.0\.3\.$/),
    )
  })

  it('too-new: asks to update the app, with no download', async () => {
    await renderLibrary({ scenario: 'plugin-too-new', waitForGrid: false })
    const title = await heading('Update this app')
    await waitFor(() => expect(document.activeElement).toBe(title))
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByRole('main').textContent).toContain('2.0.0 (API 2.0)')
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy()
  })

  it('forbidden: needs an Editor account, with the plugin’s message', async () => {
    await renderLibrary({ scenario: 'plugin-forbidden', waitForGrid: false })
    const title = await heading('This app needs a WordPress Editor account')
    await waitFor(() => expect(document.activeElement).toBe(title))
    expect(
      screen.getByText(
        'The WordPress user this app signs in as cannot upload files. It needs the Editor role.',
      ),
    ).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('moves focus to the new title when Check again finds another state', async () => {
    const { mock } = await renderLibrary({
      scenario: 'no-plugin',
      waitForGrid: false,
    })
    await heading(/Install the companion plugin/)
    mock.settings.plugin = 'outdated'
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    const title = await heading('Update the companion plugin')
    await waitFor(() => expect(document.activeElement).toBe(title))
  })
})
