import { defineGridTests } from '../support/grid.ts'
import { logIn } from '../support/session.ts'

// The grid, filters and peek against the production image under
// /wp-upload/, logged in, on the stack's WordPress (the `small` seed).
defineGridTests({ prepare: logIn, live: true })
