import { commands } from 'vitest/browser'
import type { ChosenFile, InputStep, Point } from '../../../vitest.commands'

// Real input that Vitest's userEvent lacks, through the browser commands in
// vitest.commands.ts: a finger's tap (touchscreen.tap: touch, pointer and
// mouse events, then click, as the browser makes them), raw mouse and wheel
// sequences, and the file chooser. Points are viewport coordinates.
//
//   await tap(tile)
//   await pickFiles([file], () => tap(uploadButton))

declare module 'vitest/browser' {
  interface BrowserCommands {
    input(steps: InputStep[]): Promise<void>
    armFileChooser(files: ChosenFile[]): Promise<void>
    fileChooserHandled(): Promise<void>
  }
}

export type { InputStep, Point }

/** The centre of an element, or a point at an offset from its top left. */
export function pointIn(element: Element, offset?: Point): Point {
  const rect = element.getBoundingClientRect()
  if (offset) {
    return { x: rect.left + offset.x, y: rect.top + offset.y }
  }
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

/** Resolves once the element's box is the same over two frames (not moving). */
async function stable(element: Element): Promise<void> {
  const key = () => {
    const rect = element.getBoundingClientRect()
    return `${rect.left},${rect.top},${rect.width},${rect.height}`
  }
  let last = key()
  for (let frame = 0; frame < 120; frame++) {
    await nextFrame()
    const now = key()
    if (now === last) {
      return
    }
    last = now
  }
  throw new Error('the element kept moving')
}

/**
 * Where a press would hit the element: scrolled into view, still and on
 * top, as Playwright's own tap() waits for. Retries while a layout change
 * (a resize, a closing overlay) moves it or covers it.
 */
async function pressPoint(element: Element, offset?: Point): Promise<Point> {
  let hit: Element | null = null
  for (let frame = 0; frame < 120; frame++) {
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    await stable(element)
    const point = pointIn(element, offset)
    hit = document.elementFromPoint(point.x, point.y)
    if (hit && element.contains(hit)) {
      return point
    }
    await nextFrame()
  }
  throw new Error(
    `a tap there would hit ${hit?.outerHTML.slice(0, 120) ?? 'nothing'}`,
  )
}

/** A finger's tap on an element (its centre, or `offset` from its top left). */
export async function tap(element: Element, offset?: Point): Promise<void> {
  const point = await pressPoint(element, offset)
  await commands.input([{ type: 'tap', ...point }])
}

/** A finger's tap at a viewport point. */
export function tapAt(point: Point): Promise<void> {
  return commands.input([{ type: 'tap', ...point }])
}

/**
 * Moves the mouse cursor that WebKit's touch emulation leaves at a tap off
 * the page. Once the page moves under that cursor (a strip scrolling to the
 * tapped cell), a fake mouse move sends `pointerover` as a mouse over
 * whatever is there now, which a finger never does. Call it once the tap's
 * click has landed: moving earlier can cancel a click WebKit holds back.
 */
export function moveCursorAway(): Promise<void> {
  return commands.input([{ type: 'move', x: -1, y: -1 }])
}

/** Runs raw input steps (mouse, wheel, keys held) in order. */
export function input(steps: InputStep[]): Promise<void> {
  return commands.input(steps)
}

/** A mouse drag from one point to another, in `steps` moves. */
export function mouseDrag(from: Point, to: Point, steps = 10): Promise<void> {
  return commands.input([
    { type: 'move', ...from },
    { type: 'down' },
    { type: 'move', ...to, steps },
    { type: 'up' },
  ])
}

async function toChosenFile(file: File): Promise<ChosenFile> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return { name: file.name, mimeType: file.type, base64: btoa(binary) }
}

/**
 * Answers the file chooser that `open` makes the page show with `files`, as
 * the picker would. Fails if no chooser opens.
 */
export async function pickFiles(
  files: File[],
  open: () => Promise<void>,
): Promise<void> {
  await commands.armFileChooser(await Promise.all(files.map(toChosenFile)))
  await open()
  await commands.fileChooserHandled()
}
