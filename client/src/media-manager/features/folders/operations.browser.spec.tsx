import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { commandAvailability, runCommand } from '../../core/commands/registry'
import { coreStore } from '../../core/state'
import { urlStore } from '../../core/url/useUrlState'
import { failOnReactWarnings } from '../../test/consoleErrors'
import { renderLibrary } from '../../test/renderLibrary'
import { cleanupFolders } from './test/cleanup'

// Folder operations through the real app and the mock library (folders.md
// §4–§5, system.md §2): create and rename in place, delete with its
// confirm, the context menu, and Remove from folder (no key since D93). The mock's tree: Brand (1) › Logos (2), Icons (3); Blog (4) ›
// 2025 (5), 2026 (6) › Spring campaign (7); …; Press kit (15, 6 items).

failOnReactWarnings()
afterEach(cleanupFolders)

function tree(): HTMLElement {
  return screen.getByRole('tree', { name: 'Folders' })
}

function row(name: string | RegExp): HTMLElement {
  return within(tree()).getByRole('treeitem', { name })
}

function findRow(name: string | RegExp): Promise<HTMLElement> {
  return within(tree()).findByRole('treeitem', { name })
}

async function renderColumn(search = '', scenario = 'normal') {
  const library = await renderLibrary({ search, scenario })
  await screen.findByRole('tree', { name: 'Folders' })
  return library
}

async function expectToast(text: string | RegExp): Promise<void> {
  expect(
    await screen.findAllByText(text, {}, { timeout: 3000 }),
  ).not.toHaveLength(0)
}

function focusRow(name: string | RegExp): HTMLElement {
  const element = row(name)
  act(() => element.focus())
  return element
}

describe('create (folders.md §4)', () => {
  it('N on a focused folder adds a subfolder; a taken name is suffixed and explained', async () => {
    const library = await renderColumn()
    const user = userEvent.setup()
    focusRow(/^Brand/)
    await user.keyboard('n')
    const input = await screen.findByRole('textbox', {
      name: 'New folder name',
    })
    expect(document.activeElement).toBe(input)
    // The parent opened to show the input as its last child.
    expect(row(/^Brand/).getAttribute('aria-expanded')).toBe('true')
    await user.keyboard('Logos{Enter}')
    await expectToast(
      'A folder named “Logos” is already there, so this one is “Logos (1)”.',
    )
    const created = await findRow(/^Logos \(1\)/)
    await waitFor(() => expect(document.activeElement).toBe(created))
    expect(created.getAttribute('aria-level')).toBe('2')
    const folder = library.mock.library
      .folderTree()
      .folders.find((entry) => entry.name === 'Logos (1)')
    expect(folder?.parent).toBe(1)
    // The view didn't switch to it.
    expect(library.search()).not.toContain('folder=')
  })

  it('N from the grid creates inside the folder you are viewing', async () => {
    const library = await renderColumn('?folder=4')
    const user = userEvent.setup()
    const [first] = screen.getAllByRole('gridcell')
    await user.click(first as HTMLElement)
    await user.keyboard('n')
    await screen.findByRole('textbox', { name: 'New folder name' })
    await user.keyboard('Drafts{Enter}')
    await findRow(/^Drafts/)
    // The row shows while the create is still pending: wait for the server.
    await waitFor(() => {
      const folder = library.mock.library
        .folderTree()
        .folders.find((entry) => entry.name === 'Drafts')
      expect(folder?.parent).toBe(4)
    })
  })

  it('Esc and an empty name cancel; focus returns to the parent row', async () => {
    const library = await renderColumn()
    const user = userEvent.setup()
    const before = library.mock.library.folderTree().folders.length
    focusRow(/^Team/)
    await user.keyboard('n')
    await screen.findByRole('textbox', { name: 'New folder name' })
    await user.keyboard('Something{Escape}')
    await waitFor(() =>
      expect(
        screen.queryByRole('textbox', { name: 'New folder name' }),
      ).toBeNull(),
    )
    await waitFor(() => expect(document.activeElement).toBe(row(/^Team/)))
    await user.keyboard('n')
    await screen.findByRole('textbox', { name: 'New folder name' })
    await user.keyboard('   {Enter}')
    await waitFor(() =>
      expect(
        screen.queryByRole('textbox', { name: 'New folder name' }),
      ).toBeNull(),
    )
    expect(library.mock.library.folderTree().folders.length).toBe(before)
  })

  it('the header button creates at the top level from All files', async () => {
    const library = await renderColumn()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'New folder' }))
    await screen.findByRole('textbox', { name: 'New folder name' })
    await user.keyboard('Campaigns{Enter}')
    await findRow(/^Campaigns/)
    // The row shows while the create is still pending: wait for the server.
    await waitFor(() => {
      const folder = library.mock.library
        .folderTree()
        .folders.find((entry) => entry.name === 'Campaigns')
      expect(folder?.parent).toBe(0)
    })
  })
})

describe('rename (folders.md §4)', () => {
  it('R renames in place with Undo', async () => {
    const library = await renderColumn()
    const user = userEvent.setup()
    focusRow(/^Team/)
    await user.keyboard('r')
    const input = (await screen.findByRole('textbox', {
      name: 'Rename folder Team',
    })) as HTMLInputElement
    expect(input.value).toBe('Team')
    expect(input.selectionStart).toBe(0)
    expect(input.selectionEnd).toBe(4)
    await user.keyboard('People{Enter}')
    await expectToast('Renamed to “People”')
    await findRow(/^People/)
    await waitFor(() =>
      expect(
        library.mock.library.folderTree().folders.find((f) => f.id === 14)
          ?.name,
      ).toBe('People'),
    )
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    await findRow(/^Team/)
    await waitFor(() =>
      expect(
        library.mock.library.folderTree().folders.find((f) => f.id === 14)
          ?.name,
      ).toBe('Team'),
    )
  })

  it('suffixes a taken name and says so; Esc restores; double-click renames', async () => {
    await renderColumn()
    const user = userEvent.setup()
    await user.dblClick(
      row(/^Archive/).querySelector('[class*="name"]') as HTMLElement,
    )
    await screen.findByRole('textbox', { name: 'Rename folder Archive' })
    await user.keyboard('Other{Escape}')
    await findRow(/^Archive/)
    await user.dblClick(
      row(/^Archive/).querySelector('[class*="name"]') as HTMLElement,
    )
    await screen.findByRole('textbox', { name: 'Rename folder Archive' })
    await user.keyboard('Team{Enter}')
    await expectToast('“Team” is taken here, so it’s now “Team (1)”')
  })

  it('R in the grid renames the folder you are viewing; on All files it explains', async () => {
    await renderColumn()
    const user = userEvent.setup()
    const [first] = screen.getAllByRole('gridcell')
    await user.click(first as HTMLElement)
    await user.keyboard('r')
    await expectToast('Open or focus a folder to rename it.')
  })
})

describe('delete (folders.md §5)', () => {
  it('explains the subtree, deletes it, and leaves a deleted folder you were in', async () => {
    const library = await renderColumn('?folder=7')
    const user = userEvent.setup()
    await findRow(/^Spring campaign/)
    focusRow(/^Blog/)
    await user.keyboard('{Delete}')
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText('Delete “Blog” and 3 subfolders?'),
    ).toBeTruthy()
    expect(
      within(dialog).getByText(
        '“Blog” and its 3 subfolders will be deleted. The 25 files in them move to Uncategorized. No media is deleted.',
      ),
    ).toBeTruthy()
    expect(
      within(dialog).getByText('Deleted folders can’t be restored.'),
    ).toBeTruthy()
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete 4 folders' }),
    )
    await expectToast('Deleted “Blog” · 25 files moved to Uncategorized')
    await waitFor(() => expect(library.search()).toContain('folder=0'))
    expect(within(tree()).queryByRole('treeitem', { name: /^Blog/ })).toBeNull()
    // No media was deleted: Blog's 25 files are in Uncategorized now.
    expect(library.mock.library.folderTree().counts.uncategorized).toBe(38)
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('cancels with Esc and returns focus to the row', async () => {
    await renderColumn()
    const user = userEvent.setup()
    focusRow(/^Team/)
    await user.keyboard('{Backspace}')
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Delete “Team”?')).toBeTruthy()
    expect(
      within(dialog).getByRole('button', { name: 'Delete folder' }),
    ).toBeTruthy()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(row(/^Team/)))
    expect(row(/^Team/)).toBeTruthy()
  })
})

describe('the context menu', () => {
  it('opens on right-click with the folder’s actions', async () => {
    await renderColumn()
    const user = userEvent.setup()
    await user.pointer({ keys: '[MouseRight]', target: row(/^Brand/) })
    const menu = await screen.findByRole('menu', { name: 'Folder Brand' })
    const items = within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent?.replace(/[A-Z]$|Del$/, '').trim())
    expect(items).toEqual([
      'New subfolder',
      'Rename',
      'Move to…',
      'Move upAlready at the top',
      'Move down',
      'Delete folder',
    ])
    await user.click(within(menu).getByRole('menuitem', { name: /Rename/ }))
    await screen.findByRole('textbox', { name: 'Rename folder Brand' })
  })

  it('offers only New folder on All files', async () => {
    await renderColumn()
    const user = userEvent.setup()
    await user.pointer({ keys: '[MouseRight]', target: row(/^All files/) })
    const menu = await screen.findByRole('menu', { name: 'Folders' })
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(1)
  })
})

describe('Move up and Move down (reordering without a drag)', () => {
  type Library = Awaited<ReturnType<typeof renderColumn>>

  function topLevel(library: Library): string[] {
    return library.mock.library
      .folderTree()
      .folders.filter((folder) => folder.parent === 0)
      .sort((a, b) => a.ord - b.ord)
      .map((folder) => folder.name)
  }

  function menuItem(menu: HTMLElement, name: RegExp): HTMLElement {
    return within(menu).getByRole('menuitem', { name })
  }

  it('moves a folder one place among its siblings, with Undo, keeping focus on it', async () => {
    const library = await renderColumn()
    const before = topLevel(library)
    expect(before.slice(0, 2)).toEqual(['Brand', 'Blog'])
    const user = userEvent.setup()
    await user.pointer({ keys: '[MouseRight]', target: row(/^Blog/) })
    const menu = await screen.findByRole('menu', { name: 'Folder Blog' })
    await user.click(menuItem(menu, /^Move up/))
    await expectToast('Moved “Blog” up')
    await waitFor(() =>
      expect(topLevel(library).slice(0, 2)).toEqual(['Blog', 'Brand']),
    )
    await waitFor(() => expect(document.activeElement).toBe(row(/^Blog/)))
    expect(
      row(/^Blog/).compareDocumentPosition(row(/^Brand/)) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(topLevel(library)).toEqual(before))
  })

  /** The reason an item is off, as assistive tech gets it; null when on. */
  function offReason(item: HTMLElement): string | null {
    if (item.getAttribute('aria-disabled') !== 'true') {
      return null
    }
    const id = item.getAttribute('aria-describedby') ?? ''
    return document.getElementById(id)?.textContent ?? ''
  }

  /** Arrows down the open menu to the item whose name starts with `label`. */
  async function arrowTo(
    user: ReturnType<typeof userEvent.setup>,
    menu: HTMLElement,
    label: string,
  ): Promise<HTMLElement> {
    const items = within(menu).getAllByRole('menuitem')
    for (let press = 0; press <= items.length; press += 1) {
      const active = document.activeElement as HTMLElement | null
      if (active && items.includes(active)) {
        if (active.textContent?.startsWith(label)) {
          return active
        }
      }
      await user.keyboard('{ArrowDown}')
    }
    throw new Error(`the arrow keys never reached “${label}” in the menu`)
  }

  it('is off at either end and while folders are sorted by name, saying why, and a click does nothing', async () => {
    const library = await renderColumn('', 'pro')
    const user = userEvent.setup()
    const before = topLevel(library)
    const last = before.at(-1) as string
    await user.pointer({ keys: '[MouseRight]', target: row(/^Brand/) })
    let menu = await screen.findByRole('menu', { name: 'Folder Brand' })
    expect(offReason(menuItem(menu, /^Move up/))).toBe('Already at the top')
    expect(offReason(menuItem(menu, /^Move down/))).toBeNull()
    await user.click(menuItem(menu, /^Move up/))
    // Still open, nothing moved.
    expect(menu.isConnected).toBe(true)
    expect(topLevel(library)).toEqual(before)
    await user.keyboard('{Escape}')
    await user.pointer({
      keys: '[MouseRight]',
      target: row(new RegExp(`^${last}`)),
    })
    menu = await screen.findByRole('menu', { name: `Folder ${last}` })
    expect(offReason(menuItem(menu, /^Move down/))).toBe(
      'Already at the bottom',
    )
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: 'Folder options' }))
    await user.click(
      await screen.findByRole('menuitemradio', {
        name: 'Sort folders: name A–Z',
      }),
    )
    await user.pointer({ keys: '[MouseRight]', target: row(/^Blog/) })
    menu = await screen.findByRole('menu', { name: 'Folder Blog' })
    for (const name of [/^Move up/, /^Move down/]) {
      expect(offReason(menuItem(menu, name))).toBe('Folders are sorted by name')
    }
  })

  it('reaches an item that is off with the arrow keys, which says why', async () => {
    const library = await renderColumn()
    const before = topLevel(library)
    const user = userEvent.setup()
    focusRow(/^Brand/)
    await user.keyboard('{ContextMenu}')
    const menu = await screen.findByRole('menu', { name: 'Folder Brand' })
    await waitFor(() =>
      expect(menu.contains(document.activeElement)).toBe(true),
    )
    const up = await arrowTo(user, menu, 'Move up')
    expect(offReason(up)).toBe('Already at the top')
    await user.keyboard('{Enter}')
    expect(menu.isConnected).toBe(true)
    expect(topLevel(library)).toEqual(before)
  })

  it('never moves past a folder the search hid: the menu shows the whole tree', async () => {
    const library = await renderColumn()
    const user = userEvent.setup()
    const search = screen.getByRole('searchbox', { name: 'Find folder' })
    // Only Blog's own branch matches; Brand, above it, is hidden.
    await user.type(search, 'blog')
    await waitFor(() =>
      expect(
        within(tree()).queryByRole('treeitem', { name: /^Brand/ }),
      ).toBeNull(),
    )
    await user.pointer({ keys: '[MouseRight]', target: row(/^Blog/) })
    const menu = await screen.findByRole('menu', { name: 'Folder Blog' })
    expect((search as HTMLInputElement).value).toBe('')
    expect(row(/^Brand/)).toBeTruthy()
    await user.click(menuItem(menu, /^Move up/))
    await expectToast('Moved “Blog” up')
    await waitFor(() =>
      expect(topLevel(library).slice(0, 2)).toEqual(['Blog', 'Brand']),
    )
  })

  it('works from the keyboard: the ContextMenu key, arrows and Enter', async () => {
    const library = await renderColumn()
    const user = userEvent.setup()
    focusRow(/^Brand/)
    await user.keyboard('{ContextMenu}')
    const menu = await screen.findByRole('menu', { name: 'Folder Brand' })
    await waitFor(() =>
      expect(menu.contains(document.activeElement)).toBe(true),
    )
    await arrowTo(user, menu, 'Move down')
    await user.keyboard('{Enter}')
    await expectToast('Moved “Brand” down')
    await waitFor(() =>
      expect(topLevel(library).slice(0, 2)).toEqual(['Blog', 'Brand']),
    )
    await waitFor(() => expect(document.activeElement).toBe(row(/^Brand/)))
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() =>
      expect(topLevel(library).slice(0, 2)).toEqual(['Brand', 'Blog']),
    )
  })
})

describe('Remove from folder (system.md §2, D93)', () => {
  it('removes the targets from the folder, with Undo, and focus moves on', async () => {
    const library = await renderColumn('?folder=15')
    const user = userEvent.setup()
    await waitFor(() => expect(screen.getAllByRole('gridcell')).toHaveLength(6))
    const [first, second] = screen.getAllByRole('gridcell')
    const firstId = Number(first?.dataset.mmTile)
    const secondId = Number(second?.dataset.mmTile)
    await user.click(first as HTMLElement)
    act(() => {
      runCommand('folders.remove-from-folder')
    })
    await expectToast('Removed 1 item from “Press kit”')
    await waitFor(() => expect(screen.getAllByRole('gridcell')).toHaveLength(5))
    expect(library.mock.library.item(firstId)?.folder).toBe(0)
    expect(coreStore.getState().focus).toBe(secondId)
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-mm-tile')).toBe(
        String(secondId),
      ),
    )
    // Ctrl/Cmd+Z presses the toast's Undo.
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() =>
      expect(library.mock.library.item(firstId)?.folder).toBe(15),
    )
    await waitFor(() => expect(screen.getAllByRole('gridcell')).toHaveLength(6))
  })

  it('removes exactly the given ids, not the selection (D54)', async () => {
    const library = await renderColumn('?folder=15')
    const user = userEvent.setup()
    await waitFor(() => expect(screen.getAllByRole('gridcell')).toHaveLength(6))
    const [first, second] = screen.getAllByRole('gridcell')
    const firstId = Number(first?.dataset.mmTile)
    const secondId = Number(second?.dataset.mmTile)
    await user.click(first as HTMLElement)
    await user.keyboard('x')
    act(() => {
      runCommand('folders.remove-from-folder', { ids: [secondId] })
    })
    await expectToast('Removed 1 item from “Press kit”')
    await waitFor(() =>
      expect(library.mock.library.item(secondId)?.folder).toBe(0),
    )
    expect(library.mock.library.item(firstId)?.folder).toBe(15)
    expect([...coreStore.getState().selection]).toEqual([firstId])
  })

  it('in detail, removes the item on stage only and steps on (D54)', async () => {
    const library = await renderColumn('?folder=15')
    const user = userEvent.setup()
    await waitFor(() => expect(screen.getAllByRole('gridcell')).toHaveLength(6))
    const [first, second] = screen.getAllByRole('gridcell')
    const firstId = Number(first?.dataset.mmTile)
    const secondId = Number(second?.dataset.mmTile)
    await user.click(first as HTMLElement)
    act(() => urlStore().openItem(secondId))
    await screen.findByRole('region', { name: 'Detail' })
    act(() => {
      runCommand('folders.remove-from-folder', { ids: [secondId] })
    })
    await expectToast('Removed 1 item from “Press kit”')
    await waitFor(() =>
      expect(library.mock.library.item(secondId)?.folder).toBe(0),
    )
    expect(library.mock.library.item(firstId)?.folder).toBe(15)
    await waitFor(() => {
      const item = urlStore().get().item
      expect(item).not.toBeNull()
      expect(item).not.toBe(secondId)
    })
  })

  it('is not available in All files', async () => {
    const library = await renderColumn()
    const user = userEvent.setup()
    const [first] = screen.getAllByRole('gridcell')
    const id = Number(first?.dataset.mmTile)
    const folder = library.mock.library.item(id)?.folder
    await user.click(first as HTMLElement)
    expect(commandAvailability('folders.remove-from-folder')).toMatchObject({
      ok: false,
      reason: 'Only inside a folder',
    })
    expect(runCommand('folders.remove-from-folder')).toBe(false)
    expect(library.mock.library.item(id)?.folder).toBe(folder)
  })
})

describe('an Author (D41)', () => {
  it('moves only their own items; the rest are skipped and the toast says so', async () => {
    const library = await renderColumn('', 'author')
    const user = userEvent.setup()
    const ids = screen
      .getAllByRole('gridcell')
      .map((tile) => Number(tile.dataset.mmTile))
    const { items } = library.mock.library.items(ids, 'tile')
    const own = items.find((item) => item.perms.edit)
    const others = items.find((item) => !item.perms.edit)
    if (!own || !others) throw new Error('the author scenario needs both kinds')
    const tileOf = (id: number) =>
      document.querySelector<HTMLElement>(
        `[data-mm-tile="${id}"]`,
      ) as HTMLElement
    const othersFolder = library.mock.library.item(others.id)?.folder
    await user.click(tileOf(own.id))
    await user.keyboard('x')
    await user.keyboard('{Control>}')
    await user.click(tileOf(others.id))
    await user.keyboard('{/Control}')
    await user.keyboard('m')
    await screen.findByRole('dialog')
    await user.keyboard('Archive')
    await user.keyboard('{Enter}')
    await expectToast(/skipped: you can only change your own media/)
    await waitFor(() =>
      expect(library.mock.library.item(own.id)?.folder).toBe(16),
    )
    expect(library.mock.library.item(others.id)?.folder).toBe(othersFolder)
    // Counts are the server's (D41): Archive's row shows the fake's count.
    const archive = library.mock.library
      .folderTree()
      .folders.find((folder) => folder.id === 16)
    await waitFor(() =>
      expect(row(/^Archive/).textContent).toContain(String(archive?.count)),
    )
  })
})
