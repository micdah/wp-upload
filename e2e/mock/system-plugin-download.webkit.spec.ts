import { test } from '../support/fixtures.ts'
import { downloadFlows } from '../support/plugin-download.ts'

// The downloads in WebKit (the owner's iPad runs Safari); it accepts the
// proxy's certificate like the other WebKit specs.
test.use({ browserName: 'webkit', ignoreHTTPSErrors: true })

downloadFlows()
