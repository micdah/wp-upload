import { server } from 'vitest/browser'

/**
 * Timing budgets hold only when the browser specs run one file at a time
 * (`--maxWorkers=1`, the perf tier). In the parallel suite the other
 * workers' CPU shows up as slow runs and long tasks, so there only a frozen
 * UI fails and the numbers are reported (D46, as e2e/mock/a1-perf.spec.ts).
 */
export const budgetsEnforced = server.config.maxWorkers === 1

/** `budgetMs` when budgets are enforced, else the frozen-UI bound. */
export function timingLimit(budgetMs: number, frozenMs: number): number {
  return budgetsEnforced ? budgetMs : frozenMs
}
