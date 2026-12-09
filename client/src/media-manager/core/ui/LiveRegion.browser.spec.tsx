import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { renderWithProviders } from '../../test/renderWithProviders'
import { announce } from './announce'
import { LiveRegion } from './LiveRegion'

failOnReactWarnings()
afterEach(cleanup)

function region(): HTMLElement {
  return screen.getByRole('status')
}

describe('the live region', () => {
  it('speaks a message, and a repeat of it again', async () => {
    renderWithProviders(<LiveRegion />)
    act(() => announce('Saved'))
    await waitFor(() => expect(region().textContent).toBe('Saved'))
    act(() => announce('Saved'))
    expect(region().textContent).toBe('')
    await waitFor(() => expect(region().textContent).toBe('Saved'))
  })

  it('keeps every message that arrives together, in order', async () => {
    renderWithProviders(<LiveRegion />)
    act(() => {
      announce('photo.png failed: WordPress could not create the image sizes')
      announce('1 file uploaded, 1 failed')
    })
    await waitFor(() =>
      expect(region().textContent).toBe(
        'photo.png failed: WordPress could not create the image sizes. 1 file uploaded, 1 failed',
      ),
    )
  })
})
