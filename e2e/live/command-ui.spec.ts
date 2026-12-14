import { defineCommandUiTests } from '../support/command-ui.ts'
import { logIn } from '../support/session.ts'

// The shortcut sheet and command palette against the production image under
// /wp-upload/, logged in, on the stack's WordPress (the `small` seed's
// FileBird folders and its "Annual report" PDF). Only the URL changes.
defineCommandUiTests({
  prepare: logIn,
  live: true,
  nestedFolder: { name: 'Belts', path: 'Products / Accessories' },
  hiddenPdf: { query: 'annual report', name: /^annual.report/i },
})
