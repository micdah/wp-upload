import type { Page } from '@playwright/test'

/**
 * Waits until the animations and transitions on the page have finished: two
 * frames for whatever the last step started to begin, then every finite
 * running one to end, then one more frame for what reacts to the end.
 * Endless ones (a loading shimmer) are left out. Use it instead of a fixed
 * wait before checking that a late change didn't happen.
 */
export async function animationsFinished(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const nextFrame = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    await nextFrame()
    await nextFrame()
    const finite = document.getAnimations().filter((animation) => {
      const end = Number(animation.effect?.getComputedTiming().endTime)
      return animation.playState === 'running' && Number.isFinite(end)
    })
    await Promise.all(
      finite.map((animation) =>
        animation.finished.then(
          () => undefined,
          () => undefined,
        ),
      ),
    )
    await nextFrame()
  })
}
