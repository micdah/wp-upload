// Where a click's press began.
//
// WebKit's touch adjustment may aim a tap's click at a nearby clickable
// element rather than the one under the finger (seen in WebKit's iPad
// profile: a tap on a filmstrip picture clicked its check circle). The
// pointerdown still has the element that was touched, so the check circles
// (D75) ask that instead of the click's target. It also has the pointer
// type: WebKit's click after a tap says "mouse" (seen in its iPad profile).

interface ClickLike {
  target: EventTarget | null
  timeStamp: number
  /** 0 for a keyboard activation, which no press started. */
  detail?: number
}

/** A press older than this didn't start the click being handled. */
const PRESS_MS = 1500

let lastPress: {
  target: EventTarget | null
  at: number
  pointerType: string
} | null = null

if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    (event) => {
      lastPress = {
        target: event.target,
        at: event.timeStamp,
        pointerType: event.pointerType,
      }
    },
    { capture: true, passive: true },
  )
}

/**
 * The element the press behind `event` (a click) began on; for a click
 * without a recent press still in the page (keyboard, script), the click's
 * own target.
 */
export function pressTarget(event: ClickLike): Element | null {
  const press = pressOf(event)
  const target = press ? press.target : event.target
  return target instanceof Element ? target : null
}

/** The press behind a pointer click, if it is recent and still in the page. */
function pressOf(event: ClickLike): typeof lastPress {
  const press = lastPress
  const fromPress =
    press !== null &&
    event.detail !== 0 &&
    event.timeStamp >= press.at &&
    event.timeStamp - press.at < PRESS_MS &&
    press.target instanceof Element &&
    press.target.isConnected
  return fromPress ? press : null
}

/**
 * The pointer type of the press behind `event` (a click), or of the click
 * itself without one ("mouse" when it says nothing).
 */
export function pressPointerType(
  event: ClickLike & { pointerType?: string },
): string {
  return pressOf(event)?.pointerType || event.pointerType || 'mouse'
}

/** Whether the press behind `event` began inside `selector`. */
export function pressedInside(event: ClickLike, selector: string): boolean {
  return pressTarget(event)?.closest(selector) != null
}
