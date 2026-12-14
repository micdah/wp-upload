import { defineGridTests } from '../support/grid.ts'
import { logIn } from '../support/session.ts'

// Track A1's flows against the production image under /wp-upload/, logged
// in, on the stack's WordPress (the `small` seed).
defineGridTests({ prepare: logIn, live: true })
