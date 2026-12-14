import { defineFolderTests } from '../support/folders.ts'

// Track A3's folder column against the mock build under /wp-upload-mock/
// (the prototype's 16 folders; changes live until the page reloads). The
// per-user and no-FileBird scenarios are in
// features/folders/column.browser.spec.tsx; their axe checks are in
// axe-sweep.spec.ts.
defineFolderTests({
  persists: false,
  // The mock's own dev scenario switcher isn't part of the app.
  axeExclude: ['[data-mock-devtools]'],
})
