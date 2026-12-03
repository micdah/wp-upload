import { defineBreadcrumbTests } from '../support/m4-breadcrumb.ts'

// The folder breadcrumb (D91) against the mock build under /wp-upload-mock/.
defineBreadcrumbTests({
  // The mock's own dev scenario switcher isn't part of the app.
  axeExclude: ['[data-mock-devtools]'],
  nested: ['Blog', '2026', 'Spring campaign'],
})
