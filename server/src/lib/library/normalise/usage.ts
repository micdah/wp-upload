import type { UsageResponse } from '../../../../../shared/library-api.ts'
import type { PluginUsageResponse } from '../../../../../shared/plugin-api.ts'

/** The plugin's `/usage` answer, with `unreadable` even from builds without it. */
export function normaliseUsage(response: PluginUsageResponse): UsageResponse {
  return {
    rev: response.rev,
    complete: response.complete,
    items: response.items.map((item) => ({
      id: item.id,
      count: item.count,
      unreadable: item.unreadable ?? 0,
      refs: item.refs,
    })),
  }
}
