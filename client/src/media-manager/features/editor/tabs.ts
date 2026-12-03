// The inspector tab that was open before Edit: Save and Cancel go back to it
// (inspector.md §6, usually Info).

import { coreStore } from '../../core/state'
import type { InspectorTab } from '../../core/state/store'

let previous: InspectorTab = 'info'
let tracking = false

export function trackInspectorTabs(): void {
  if (tracking) {
    return
  }
  tracking = true
  coreStore.subscribe((state, before) => {
    const tab = before.panels.inspectorTab
    if (state.panels.inspectorTab !== tab && tab !== 'edit') {
      previous = tab
    }
  })
}

export function previousInspectorTab(): InspectorTab {
  return previous
}
