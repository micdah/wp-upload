import { MantineProvider } from '@mantine/core'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { FileEntry } from '../hooks/useUploadQueue'
import { theme } from '../theme'
import { FileQueueItem } from './FileQueueItem'

const WARNING =
  'WordPress saved the file but then refused part of the upload (HTTP 400: Invalid parameter(s): terms). Some of its details may be missing.'

function uploaded(warning?: string): FileEntry {
  const file = new File(['jpeg bytes'], 'photo.jpg', { type: 'image/jpeg' })
  return {
    id: 'one',
    file,
    name: file.name,
    size: file.size,
    status: 'success',
    progress: 100,
    error: null,
    result: {
      id: 7,
      title: 'photo',
      sourceUrl: 'https://example.com/wp-content/uploads/photo.jpg',
      mimeType: 'image/jpeg',
      ...(warning === undefined ? {} : { warning }),
    },
    previewUrl: null,
    duplicateMatches: [],
    folder: null,
  }
}

function renderItem(item: FileEntry) {
  const noop = () => {}
  return render(
    <MantineProvider theme={theme} defaultColorScheme='dark'>
      <ul>
        <FileQueueItem
          item={item}
          onConfirm={noop}
          onRetry={noop}
          onRemove={noop}
        />
      </ul>
    </MantineProvider>,
  )
}

describe('FileQueueItem', () => {
  it('shows the warning of an upload WordPress saved despite an error', () => {
    const { getByText, queryByRole } = renderItem(uploaded(WARNING))
    expect(getByText('Uploaded')).toBeTruthy()
    expect(getByText(WARNING)).toBeTruthy()
    expect(queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('shows no warning for a plain upload', () => {
    const { queryByText } = renderItem(uploaded())
    expect(queryByText(/WordPress saved the file/)).toBeNull()
  })
})
