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

  it('speaks only the last of a burst', async () => {
    renderWithProviders(<LiveRegion />)
    act(() => {
      announce('photo-1, 2 of 93')
      announce('photo-2, 3 of 93')
      announce('photo-3, 4 of 93')
    })
    await waitFor(() => expect(region().textContent).toBe('photo-3, 4 of 93'))
  })

  it('speaks an appended message after the one before it', async () => {
    renderWithProviders(<LiveRegion />)
    act(() => {
      announce('photo.png failed: WordPress could not create the image sizes')
      announce('1 file uploaded, 1 failed', { append: true })
    })
    await waitFor(() =>
      expect(region().textContent).toBe(
        'photo.png failed: WordPress could not create the image sizes. 1 file uploaded, 1 failed',
      ),
    )
  })
})
