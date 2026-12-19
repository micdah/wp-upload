import { defineBrowserCommand } from '@vitest/browser-playwright'
import type { Frame, Page } from 'playwright'

// Input the `browser` project's userEvent lacks, run by Playwright in the
// test's page: a real touchscreen tap, raw mouse and wheel sequences, and the
// file chooser. Specs call them through test/input.ts, with points in the
// test iframe's viewport, which these map to the page's.

export interface Point {
  x: number
  y: number
}

export type InputStep =
  | { type: 'tap'; x: number; y: number }
  | { type: 'move'; x: number; y: number; steps?: number }
  | { type: 'down' }
  | { type: 'up' }
  | { type: 'click'; x: number; y: number; clickCount?: number }
  | { type: 'dblclick'; x: number; y: number }
  | { type: 'wheel'; deltaX: number; deltaY: number }
  | { type: 'keyDown'; key: string }
  | { type: 'keyUp'; key: string }

export interface ChosenFile {
  name: string
  mimeType: string
  base64: string
}

async function iframeToPage(frame: Frame): Promise<(point: Point) => Point> {
  const iframe = await frame.frameElement()
  const box = await iframe.boundingBox()
  if (!box) {
    throw new Error('the test iframe is not on screen')
  }
  const inner = await iframe.evaluate((node) => {
    const element = node as HTMLElement
    return {
      left: element.clientLeft,
      top: element.clientTop,
      width: element.clientWidth,
    }
  })
  // The orchestrator scales the iframe down when it doesn't fit the page.
  const scale = inner.width > 0 ? box.width / (inner.width + 2 * inner.left) : 1
  return ({ x, y }) => ({
    x: box.x + (inner.left + x) * scale,
    y: box.y + (inner.top + y) * scale,
  })
}

async function runStep(
  page: Page,
  toPage: (point: Point) => Point,
  step: InputStep,
): Promise<void> {
  switch (step.type) {
    case 'tap': {
      const at = toPage(step)
      await page.touchscreen.tap(at.x, at.y)
      return
    }
    case 'move': {
      const at = toPage(step)
      await page.mouse.move(at.x, at.y, { steps: step.steps ?? 1 })
      return
    }
    case 'down':
      await page.mouse.down()
      return
    case 'up':
      await page.mouse.up()
      return
    case 'click': {
      const at = toPage(step)
      await page.mouse.click(at.x, at.y, { clickCount: step.clickCount ?? 1 })
      return
    }
    case 'dblclick': {
      const at = toPage(step)
      await page.mouse.dblclick(at.x, at.y)
      return
    }
    case 'wheel':
      await page.mouse.wheel(step.deltaX, step.deltaY)
      return
    case 'keyDown':
      await page.keyboard.down(step.key)
      return
    case 'keyUp':
      await page.keyboard.up(step.key)
      return
  }
}

const input = defineBrowserCommand<[steps: InputStep[]]>(async (ctx, steps) => {
  const toPage = await iframeToPage(await ctx.frame())
  for (const step of steps) {
    await runStep(ctx.page, toPage, step)
  }
})

// The next file chooser the page opens, per test session.
const fileChoosers = new Map<string, Promise<void>>()

const armFileChooser = defineBrowserCommand<[files: ChosenFile[]]>(
  async (ctx, files) => {
    const chosen = ctx.page
      .waitForEvent('filechooser', { timeout: 10_000 })
      .then((chooser) =>
        chooser.setFiles(
          files.map((file) => ({
            name: file.name,
            mimeType: file.mimeType,
            buffer: Buffer.from(file.base64, 'base64'),
          })),
        ),
      )
    // Rejections surface in fileChooserHandled.
    chosen.catch(() => {})
    fileChoosers.set(ctx.sessionId, chosen)
  },
)

const fileChooserHandled = defineBrowserCommand<[]>(async (ctx) => {
  const chosen = fileChoosers.get(ctx.sessionId)
  fileChoosers.delete(ctx.sessionId)
  if (!chosen) {
    throw new Error('armFileChooser() was not called')
  }
  await chosen
})

export const browserCommands = { input, armFileChooser, fileChooserHandled }
