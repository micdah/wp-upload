// The perf budget (implementation plan §9) and what a run over it does (D46). Kept apart from
// measure.mjs so `node --test 'dev/perf/*.test.mjs'` can check it without a stack. Never shipped.

export const BUDGET_P95_MS = 300
export const BUDGET_COLLECTION_GZIP_BYTES = 250_000
/** The collection payload in any sort; the default sort has the tighter budget above. */
export const BUDGET_COLLECTION_ANY_SORT_GZIP_BYTES = 300_000
export const DEFAULT_SORT = 'date-desc'
/** Every sort /collection accepts (the plugin API reference, /collection). */
export const COLLECTION_SORTS = [
  'date-desc',
  'date-asc',
  'title-asc',
  'name-asc',
  'size-desc',
  'size-asc',
  'dimensions-desc',
  'type-asc',
]

/** The budget lines a run broke: a budgeted request's p95, or the collection payload. */
export function budgetFailures(results) {
  const failures = []
  for (const result of results) {
    if (result.budgeted && result.p95 > BUDGET_P95_MS) {
      failures.push(
        `${result.name}: p95 ${result.p95} ms > ${BUDGET_P95_MS} ms`,
      )
    }
  }
  const collection = results.find(
    (result) => result.route === '/wp-upload/v1/collection',
  )
  if (collection && collection.gzipBytes > BUDGET_COLLECTION_GZIP_BYTES) {
    failures.push(
      `collection payload ${collection.gzipBytes} B gzip > ${BUDGET_COLLECTION_GZIP_BYTES} B`,
    )
  }
  return failures
}

/** The budget each sort's payload has. */
export function payloadBudgetFor(sort) {
  return sort === DEFAULT_SORT
    ? BUDGET_COLLECTION_GZIP_BYTES
    : BUDGET_COLLECTION_ANY_SORT_GZIP_BYTES
}

/** The payload lines a run broke: `payloads` is `{ sort, gzipBytes }` per sort. */
export function payloadFailures(payloads) {
  return payloads
    .filter(({ sort, gzipBytes }) => gzipBytes > payloadBudgetFor(sort))
    .map(
      ({ sort, gzipBytes }) =>
        `collection payload sorted by ${sort}: ${gzipBytes} B gzip > ${payloadBudgetFor(sort)} B`,
    )
}

/**
 * D46: local runs enforce the budget (this machine is the reference), so a run over it fails.
 * The `[perf]` CI job is report-only (`WPU_PERF_REPORT_ONLY=true`): GitHub's runners are
 * slower, so it records and uploads the numbers and never fails on the budget.
 */
export function reportOnlyFrom(env) {
  return env.WPU_PERF_REPORT_ONLY === 'true'
}

/** The process exit code for a finished run. */
export function exitCodeFor(failures, reportOnly) {
  return failures.length > 0 && !reportOnly ? 1 : 0
}
