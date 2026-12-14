import { defineCoreFlowTests } from '../support/core-flow.ts'
import { logIn } from '../support/session.ts'

// The core flow against the production image under /wp-upload/, logged in,
// on the stack's WordPress (the `small` seed): saved text survives a reload.
defineCoreFlowTests({
  prepare: logIn,
  live: true,
  persists: true,
  slowWrites: { route: true },
  lastItemStop: true,
})
