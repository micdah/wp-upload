import type { JobKind } from '../../../../shared/constants.ts'
import { getJobs } from '../../../../shared/routes/library.ts'
import type { JobsResponse } from '../../../../shared/schemas/index.ts'
import { sendNoStore } from '../../lib/library/cache.ts'
import { lookupJob } from '../../lib/library/jobs.ts'
import { createRouter } from '../../lib/router.ts'
import { addLibraryRoute } from './addLibraryRoute.ts'

// GET jobs: polls jobs of any kind. `upload/jobs`
// (upload.ts) reads the same registry but only finds upload jobs.

export const jobsRouter = createRouter()

/** The jobs with these ids, finding only jobs of `kinds` (all when omitted). */
export function findJobs(
  ids: readonly string[],
  kinds?: readonly JobKind[],
): JobsResponse {
  return { jobs: ids.map((id) => lookupJob(id, kinds)) }
}

addLibraryRoute(jobsRouter, getJobs, (c) =>
  sendNoStore(c, getJobs, findJobs(c.req.valid('query').ids)),
)
