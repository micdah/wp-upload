import { env } from '../../config/env.ts'

// The server's WordPress concurrency budget (UPLOAD_CONCURRENCY), shared by
// uploads and image jobs: it caps how many run against WordPress at once,
// however many jobs the client(s) hand over, so a runaway client or several
// browser tabs can't overload the site. Slots are granted first come, first
// served.
let activeSlots = 0
const waiting: Array<() => void> = []

export function acquireSlot(): Promise<void> {
  if (activeSlots < env.uploadConcurrency) {
    activeSlots++
    return Promise.resolve()
  }
  return new Promise((resolve) => waiting.push(resolve))
}

export function releaseSlot(): void {
  const next = waiting.shift()
  if (next) next()
  else activeSlots--
}

/** Slots held right now; specs check that every job gives its slot back. */
export function activeSlotCount(): number {
  return activeSlots
}
