import { defineDetailTests } from '../support/detail.ts'

// Detail mode against the mock build under /wp-upload-mock/.
defineDetailTests({
  // The mock's own dev scenario switcher isn't part of the app.
  axeExclude: ['[data-mock-devtools]'],
  // brand-assets.zip in the mock's sample data (mocks/fake/data/media.json).
  archiveId: 1092,
  videoPosters: true,
})
