// Commands are the palette's contract: it lists every
// implemented command that is available and runs it without arguments. The
// ones that can't run without arguments are listed here, each saying how the
// palette offers it:
//
// - 'bindings': through its key bindings' arguments and labels ("Larger
//   thumbnails" is `grid.density-step { direction: 1 }`);
// - 'never': not at all (it only makes sense in context: moving focus,
//   stepping, a tile's Retry).
//
// The record's type is every declared command whose argument is required, so
// a feature that declares one (module augmentation of CommandMap) and doesn't
// list it here fails the typecheck; commands.browser.spec.tsx checks the
// implemented commands at run time as well.

import type { CommandMap, CommandName } from '../../core/commands/registry'

/**
 * Declared commands that can't run without an argument. `test.*` commands
 * are specs' own declarations (registry.spec.ts), never implemented in the app.
 */
export type ArgumentCommand = Exclude<
  {
    [K in CommandName]: undefined extends CommandMap[K]
      ? never
      : CommandMap[K] extends void
        ? never
        : K
  }[CommandName],
  `test.${string}`
>

export type ArgumentUse = 'bindings' | 'never'

export const ARGUMENT_COMMANDS: {
  readonly [K in ArgumentCommand]: ArgumentUse
} = {
  'grid.move-focus': 'never',
  'detail.step': 'never',
  'detail.zoom-step': 'bindings',
  'grid.density-step': 'bindings',
  'inspector.open-tab': 'never',
  'upload.retry': 'never',
}

export function argumentUse(name: CommandName): ArgumentUse | null {
  return Object.hasOwn(ARGUMENT_COMMANDS, name)
    ? ARGUMENT_COMMANDS[name as ArgumentCommand]
    : null
}

/**
 * Commands the palette never lists even though they run without arguments:
 * the palette itself, and the context menus (they open at a tree row's or a
 * tile's place).
 */
export const PALETTE_HIDDEN: ReadonlySet<CommandName> = new Set<CommandName>([
  'palette.open',
  'folders.context-menu',
  'items.context-menu',
])
