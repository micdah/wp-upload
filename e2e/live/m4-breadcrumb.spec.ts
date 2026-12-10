import { defineBreadcrumbTests } from '../support/m4-breadcrumb.ts'
import { logIn } from '../support/session.ts'

// The folder breadcrumb (D91) against the production image under /wp-upload/,
// logged in, on the stack's WordPress (the `small` seed's FileBird folders).
// Only the URL changes.
defineBreadcrumbTests({
  prepare: logIn,
  live: true,
  nested: ['Products', 'Accessories', 'Belts'],
})
