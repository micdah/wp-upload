// The screens' lazy chunk: Boot loads it only in a blocking plugin state.

import { Onboarding } from './Onboarding'
import { PluginStateScreen } from './PluginStateScreen'
import type { PluginScreenProps } from './types'

/** The screen for `plugin.state`. */
export default function PluginScreen(props: PluginScreenProps) {
  return props.plugin.state === 'missing' ? (
    <Onboarding {...props} />
  ) : (
    <PluginStateScreen {...props} />
  )
}
