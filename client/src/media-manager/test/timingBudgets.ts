import { inject } from 'vitest'

declare module 'vitest' {
  export interface ProvidedContext {
    /** WPU_TIMING_BUDGETS, handed to the browser by vitest.config.ts. */
    timingBudgets: string
  }
}

/**
 * Timing budgets are enforced only when asked for explicitly:
 * WPU_TIMING_BUDGETS=enforce, which `dev/run test perf-tier` sets for these
 * specs running alone (`--maxWorkers=1`). Everywhere else (the parallel
 * suite, where other workers' CPU shows up as slow runs and long tasks, and
 * the report-only `[perf]` CI job) only a frozen UI fails and the
 * numbers are reported.
 */
export const budgetsEnforced = inject('timingBudgets') === 'enforce'

/** `budgetMs` when budgets are enforced, else the frozen-UI bound. */
export function timingLimit(budgetMs: number, frozenMs: number): number {
  return budgetsEnforced ? budgetMs : frozenMs
}

/** Logs a measurement over its budget when this run doesn't enforce it. */
export function noteOverBudget(what: string, ms: number, budgetMs: number) {
  if (!budgetsEnforced && ms > budgetMs) {
    console.log(
      `[timing budgets] over budget, not enforced: ${what} ${ms.toFixed(1)} ms > ${budgetMs} ms`,
    )
  }
}

/**
 * Logs a measurement under the tag the perf tier's report collects, marked
 * when it is over its budget.
 */
export function reportTiming(what: string, ms: number, budgetMs: number) {
  const over = ms > budgetMs ? ', over budget' : ''
  console.log(
    `[timing budgets] ${what}: ${ms.toFixed(1)} ms (budget ${budgetMs} ms${over})`,
  )
}
