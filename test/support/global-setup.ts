import {
  drainMaintenance,
  ensureMediaIndexReady,
  PLUGIN,
  resetVariant,
  rest,
} from './plugin-api.ts'

// Runs once before the suite: the stack must answer, the companion plugin must be active, the
// variants start from their defaults, and the media index is ready with maintenance drained (a
// plugin build the snapshot wasn't taken with starts without its index).
export default async function setup(): Promise<void> {
  const reply = await rest('GET', `${PLUGIN}/info`)
  if (reply.status !== 200) {
    throw new Error(
      `GET wp-upload/v1/info answered ${reply.status}: ${reply.text.slice(0, 300)}. Is the stack up and seeded (npm run stack:up)?`,
    )
  }
  await resetVariant()
  await ensureMediaIndexReady()
  await drainMaintenance()
}
