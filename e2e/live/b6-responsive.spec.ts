import { defineResponsiveTests } from '../support/b6-responsive.ts'
import { logIn } from '../support/session.ts'

// Track B6 (responsive layouts) against the production image under
// /wp-upload/, logged in, on the stack's WordPress (the `small` seed). It
// only reads: the sort it picks lives in the URL.
defineResponsiveTests({ prepare: logIn })
