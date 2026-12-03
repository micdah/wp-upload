import { defineB5Tests } from '../support/b5.ts'

// Track B5's sheet and palette against the mock build under /wp-upload-mock/
// (the prototype's 93 items and 16 folders).
defineB5Tests({
  // The mock's own dev scenario switcher isn't part of the app.
  axeExclude: ['[data-mock-devtools]'],
  nestedFolder: { name: 'Spring campaign', path: 'Blog / 2026' },
  hiddenPdf: { query: 'annual report', name: /^annual.report/i },
})
