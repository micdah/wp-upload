import { defineResponsiveTests } from '../support/b6-responsive.ts'

// Track B6 (responsive layouts) against the mock build under /wp-upload-mock/.
defineResponsiveTests({
  // The mock's own dev scenario switcher isn't part of the app.
  axeExclude: ['[data-mock-devtools]'],
})
