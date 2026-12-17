import { defineGridTests } from '../support/grid.ts'

// The grid, filters and peek against the mock build under /wp-upload-mock/
// (the fake library).
defineGridTests({
  // The mock's own dev scenario switcher isn't part of the app.
  axeExclude: ['[data-mock-devtools]'],
})
