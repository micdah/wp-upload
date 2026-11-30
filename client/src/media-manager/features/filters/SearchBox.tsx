// Search in the toolbar (interaction-spec §3): filters as you type, 150 ms
// after the last keystroke. Every word must match, each in any of the
// plugin's search fields (server-api.md §6); the placeholder says the
// first part, the description and a tooltip on the empty focused box the
// rest. The text is the URL's `q`, written with replace (D16).
//
// - Enter writes at once; Esc clears the text, and Esc on an empty box
//   leaves it (the keymap blurs a text field on Esc). The ✕ button clears
//   too, and keeps focus in the box.
// - The box follows the URL when `q` changes elsewhere (Clear filters,
//   Back/Forward), but never while a keystroke is waiting to be written.

import { TextInput, Tooltip } from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { CloseIcon, SearchIcon } from '../../core/ui/icons'
import { normaliseQuery } from '../../core/url/codec'
import { urlStore, useUrlState } from '../../core/url/useUrlState'
import classes from './Filters.module.css'
import { SEARCH_HINT } from './model'

/** Keystrokes are written to the URL this long after the last one. */
export const SEARCH_DEBOUNCE_MS = 150

export function SearchBox() {
  // The Trash ignores search (server-api.md §6).
  const inTrash = useUrlState((state) => state.folder === 'trash')
  return inTrash ? null : <Search />
}

function Search() {
  const q = useUrlState((state) => state.q)
  const [text, setText] = useState(q ?? '')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(false)

  // Follow the URL, unless a keystroke is still on its way there.
  useEffect(() => {
    if (timer.current !== null) return
    setText((current) => (normaliseQuery(current) === q ? current : (q ?? '')))
  }, [q])

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )

  const write = (value: string) => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
    const next = normaliseQuery(value)
    if (urlStore().get().q !== next) {
      urlStore().navigate({ q: next })
    }
  }

  const schedule = (value: string) => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      write(value)
    }, SEARCH_DEBOUNCE_MS)
  }

  const clear = () => {
    setText('')
    write('')
  }

  return (
    // While the empty box has focus (also on touch, where hover tooltips
    // never show); typing hides it.
    <Tooltip
      label={SEARCH_HINT}
      opened={focused && text === ''}
      multiline
      w={280}
      position='bottom-start'
      withinPortal
    >
      <TextInput
        ref={input}
        className={classes.search}
        classNames={{
          input: classes.searchInput,
          description: classes.visuallyHidden,
        }}
        type='search'
        size='sm'
        leftSection={<SearchIcon size={16} aria-hidden />}
        rightSection={
          text === '' ? undefined : (
            <button
              type='button'
              className={classes.searchClear}
              aria-label='Clear search'
              title='Clear search'
              // Keeps focus (and the iPad's keyboard) in the box.
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                clear()
                input.current?.focus()
              }}
            >
              <CloseIcon size={14} aria-hidden />
            </button>
          )
        }
        rightSectionPointerEvents='all'
        placeholder='Search: every word must match'
        aria-label='Search media'
        // Mantine wires the description up as the input's aria-describedby.
        description={SEARCH_HINT}
        autoComplete='off'
        spellCheck={false}
        value={text}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => {
          const value = event.currentTarget.value
          setText(value)
          schedule(value)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            write(text)
          } else if (event.key === 'Escape' && text !== '') {
            // Clear first; a second Esc leaves the field (the keymap).
            event.preventDefault()
            clear()
          }
        }}
      />
    </Tooltip>
  )
}
