import type { PluginState } from '../../../../../../shared/constants'
import type { PluginStatus } from '../../../../../../shared/schemas'

/** What Boot hands a plugin-state screen. */
export interface PluginScreenProps {
  plugin: PluginStatus
  /**
   * Re-runs bootstrap and resolves with the plugin state it reports now
   * (null when it failed or WordPress didn't answer). Boot swaps the screen
   * when that differs from `plugin.state`.
   */
  onCheck: () => Promise<PluginState | null>
}
