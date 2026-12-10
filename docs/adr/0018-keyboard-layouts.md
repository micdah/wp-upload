# 0018 — Keyboard shortcuts work on US and Danish layouts

Status: Accepted

## Context

The app is meant to be driven from the keyboard: around forty shortcuts, many of them single keys. Its users
type on US and Danish layouts, on desktops and on an iPad's Magic Keyboard. Many common shortcut keys (`[`,
`]`, `\`, `@`, `$`, `~`) need AltGr or Option on a Danish keyboard, and the iPad's keyboard has no F-keys or
forward Delete. Keys must also never fire while the user types in a field.

## Decision

- Shortcuts match `event.key` and use only keys typed without extra modifiers on both layouts: letters,
  digits, `, . - + ?`, named keys, and `Ctrl/Cmd` with a letter or `Enter`. Never `[ ] { } \ | @ $ ~`, F-keys,
  Alt or AltGr. The key map asserts this when bindings are registered.
- **One dispatcher** routes global keys. It ignores IME composition, text fields (except `Esc` and
  `Ctrl/Cmd+Enter`), open modals, menus and listboxes, and components that claim their own keys.
- **`Esc` closes layers** innermost first, through one layer stack; a hover tooltip isn't a layer.
- **Single-key shortcuts work page-wide** and can't be turned off for 1.0. This is an accepted exception to
  WCAG 2.1.4 (ADR 0019); a switch to turn them off is the intended fix.

## Alternatives considered

- **`event.code` (physical keys).** The printed letter and the action would disagree on other layouts.
- **Common bracket and symbol shortcuts.** Unreachable without AltGr on a Danish keyboard.
- **`Cmd+Backspace` for delete.** Breaks the "modifier only with a letter or `Enter`" rule; `Backspace` aliases
  `Delete` instead (ADR 0016).
- **A setting to turn single-key shortcuts off, for 1.0.** Deferred; recorded as a known gap.

## Consequences

- Some familiar shortcuts from other apps are unavailable by design.
- Every new binding is checked against both layouts by tests, and the `?` sheet is generated from the live map.
- Speech-input users can trigger single-key shortcuts by accident until the switch exists.
