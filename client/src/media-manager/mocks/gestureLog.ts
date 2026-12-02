// A gesture log for checking pinches on a real device (mock build only):
// open the mock with `?mock-gesturelog` and a panel in the bottom-left corner
// lists the gesture, wheel, touch and pointer events over detail's stage,
// and every change of the page's own zoom (visualViewport.scale).
//
// It shows what a device really sends for a pinch (M3 feel review: a
// trackpad pinch on the iPad didn't zoom the stage). Each line has the
// event's type, Safari's `scale`, `ctrlKey`, `metaKey` and `deltaY` (ctrl+wheel),
// `pointerType` and the number of touches, and whether the app cancelled it.
// A run of the same event type is one line with a count, so a pinch's
// hundreds of moves don't push everything else out. Presses (pointerdown,
// pointerup, touchstart, touchend, touchcancel) and clicks anywhere are
// listed too, with the element they reached, so "reached the page but no
// click" is told apart from "never reached"; so is any scroll of the page.
// After a pan or pinch over the stage (wheel, pointer or gesture moves), a
// "frames" line gives the page's main-thread frame times (requestAnimation-
// Frame): how many, how many took longer than 1.5 × the typical one
// (dropped), and the worst. A native scroll runs on the compositor, so that
// line can look fine while the scroll stutters: a "stage scrolls" line
// gives the stage's own scroll events in the same pan (one per frame the
// scroll moved), their typical gap and the worst gap.
//
// Plain DOM, outside React, like the key log (keyLog.ts).

const PARAM = 'mock-gesturelog'
const PANEL_ID = 'wpu-mock-gesture-log'
const MAX_LINES = 14
const STAGE = '[data-mm-stage]'
/** Presses logged wherever they land. */
const PRESSES = new Set([
  'pointerdown',
  'pointerup',
  'touchstart',
  'touchend',
  'touchcancel',
])
/** Events that mean a pan or pinch is under way over the stage. */
const PAN_EVENTS = new Set([
  'wheel',
  'pointermove',
  'touchmove',
  'gesturechange',
])
/** A pan with no event for this long is over. */
const PAN_IDLE_MS = 300
/** Event types that come in runs, and how far back a run may continue. */
const MOVES = new Set(['gesturechange', 'wheel', 'touchmove', 'pointermove'])
const MERGE_REACH = 4

const EVENT_TYPES = [
  'gesturestart',
  'gesturechange',
  'gestureend',
  'wheel',
  'touchstart',
  'touchmove',
  'touchend',
  'touchcancel',
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
] as const

function createPanel(): HTMLElement {
  const panel = document.createElement('div')
  panel.id = PANEL_ID
  // The slice's axe checks skip the mock's own dev UI.
  panel.dataset.mockDevtools = ''
  panel.setAttribute('aria-hidden', 'true')
  Object.assign(panel.style, {
    position: 'fixed',
    // Bottom left, above the mock's scenario switcher: clear of the
    // toolbar and the selection bar's ✕.
    left: '8px',
    bottom: '64px',
    zIndex: '2147483646',
    maxWidth: 'min(520px, calc(100vw - 16px))',
    padding: '6px 8px',
    borderRadius: '6px',
    font: '11px/1.4 ui-monospace, monospace',
    color: '#ffffff',
    background: 'rgba(17, 24, 39, 0.85)',
    pointerEvents: 'none',
    whiteSpace: 'pre',
  })
  panel.textContent = 'gesture log: open an image and pinch over it'
  document.body.append(panel)
  return panel
}

function rounded(value: unknown, digits = 2): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? String(Math.round(value * 10 ** digits) / 10 ** digits)
    : '–'
}

/**
 * Measures frame times while a pan is under way (activity() on each of its
 * events) and reports a summary once it has been idle for PAN_IDLE_MS.
 */
function createFrameMeter(report: (kind: string, summary: string) => void): {
  activity(): void
  scrolled(time: number): void
} {
  let times: number[] = []
  let scrolls: number[] = []
  let lastActivity = 0
  let running = false
  const frame = (time: number) => {
    times.push(time)
    if (performance.now() - lastActivity < PAN_IDLE_MS) {
      requestAnimationFrame(frame)
      return
    }
    running = false
    const gaps = times.slice(1).map((at, index) => at - (times[index] ?? at))
    times = []
    if (gaps.length < 2) return
    const sorted = [...gaps].sort((a, b) => a - b)
    const typical = sorted[Math.floor(sorted.length / 2)] ?? 16
    const dropped = gaps.filter((gap) => gap > typical * 1.5).length
    const worst = sorted[sorted.length - 1] ?? 0
    report(
      'frames',
      `frames (main thread): ${gaps.length} at ${rounded(typical, 1)} ms, dropped ${dropped}, worst ${rounded(worst, 1)} ms`,
    )
    const scrollGaps = scrolls
      .slice(1)
      .map((at, index) => at - (scrolls[index] ?? at))
      .sort((a, b) => a - b)
    if (scrolls.length > 0) {
      const typicalScroll = scrollGaps[Math.floor(scrollGaps.length / 2)] ?? 0
      report(
        'stage-scrolls',
        `stage scrolls: ${scrolls.length}, typical gap ${rounded(typicalScroll, 1)} ms, worst ${rounded(scrollGaps[scrollGaps.length - 1] ?? 0, 1)} ms`,
      )
    }
    scrolls = []
  }
  return {
    scrolled(time: number) {
      scrolls.push(time)
    },
    activity() {
      lastActivity = performance.now()
      if (!running) {
        running = true
        requestAnimationFrame(frame)
      }
    },
  }
}

/** A click's target: tag, then its button's label, if any. */
function describeTarget(target: EventTarget | null): string {
  if (!(target instanceof Element)) return String(target)
  const button = target.closest('button, [role="button"], a')
  const label =
    button?.getAttribute('aria-label') ?? button?.textContent?.trim() ?? ''
  return `${target.tagName.toLowerCase()}${label ? ` in "${label.slice(0, 30)}"` : ''}`
}

/** Over the stage: aimed inside it, or at the document over it. */
function overStage(event: Event): boolean {
  const stage = document.querySelector(STAGE)
  if (!stage) return false
  const target = event.target
  if (target instanceof Node && stage.contains(target)) return true
  if (target instanceof Element) return false
  const { clientX, clientY } = event as Partial<MouseEvent>
  if (typeof clientX !== 'number' || typeof clientY !== 'number') return false
  const box = stage.getBoundingClientRect()
  return (
    clientX >= box.left &&
    clientX <= box.right &&
    clientY >= box.top &&
    clientY <= box.bottom
  )
}

/** The fields that tell pinches apart, for one event. */
export function describeEvent(event: Event): string {
  const parts = [event.type]
  const fields = event as Partial<
    WheelEvent & PointerEvent & TouchEvent & { scale: number }
  >
  if (event.type.startsWith('gesture')) {
    parts.push(`scale=${rounded(fields.scale, 3)}`)
  }
  if (event.type === 'wheel') {
    parts.push(
      `deltaY=${rounded(fields.deltaY)}`,
      `mode=${fields.deltaMode ?? '–'}`,
    )
  }
  if (event.type.startsWith('pointer')) {
    parts.push(`pointerType=${fields.pointerType || '–'}`)
    parts.push(`id=${fields.pointerId ?? '–'}`)
  }
  if (event.type.startsWith('touch')) {
    parts.push(`touches=${fields.touches?.length ?? '–'}`)
  }
  if ('ctrlKey' in event) {
    parts.push(`ctrl=${fields.ctrlKey ? 'y' : 'n'}`)
    parts.push(`meta=${fields.metaKey ? 'y' : 'n'}`)
  }
  if (typeof fields.clientX === 'number') {
    parts.push(
      `at=${Math.round(fields.clientX)},${Math.round(fields.clientY ?? 0)}`,
    )
  }
  return parts.join(' ')
}

/** Installs the gesture log when the page was opened with `?mock-gesturelog`. */
export function installGestureLogIfRequested(): void {
  if (!new URLSearchParams(window.location.search).has(PARAM)) {
    return
  }
  const panel = createPanel()
  const lines: { type: string; text: string; count: number }[] = []
  const render = () => {
    const scale = window.visualViewport?.scale
    const header = `page zoom ${rounded(scale)} · newest first`
    panel.textContent = [
      header,
      ...lines.map((line) =>
        line.count > 1 ? `${line.text} ×${line.count}` : line.text,
      ),
    ].join('\n')
  }
  const add = (type: string, text: string) => {
    // A move merges into a recent line of its type, so hovering pointer
    // moves don't split a pinch's run of gesturechange or wheel lines.
    const reach = MOVES.has(type) ? MERGE_REACH : 1
    const same = lines.slice(0, reach).find((line) => line.type === type)
    if (same) {
      same.text = text
      same.count += 1
    } else {
      lines.unshift({ type, text, count: 1 })
      lines.length = Math.min(lines.length, MAX_LINES)
    }
    render()
  }
  const frames = createFrameMeter((kind, summary) => add(kind, summary))
  const listen = (event: Event) => {
    const overTheStage = overStage(event)
    if (event.type === 'click' || (PRESSES.has(event.type) && !overTheStage)) {
      window.setTimeout(() => {
        add(event.type, `${event.type} → ${describeTarget(event.target)}`)
      }, 0)
      return
    }
    if (!overTheStage) return
    if (PAN_EVENTS.has(event.type)) frames.activity()
    // Read the outcome once the app's listeners (stage and window) ran.
    window.setTimeout(() => {
      const outcome = event.defaultPrevented ? 'cancelled' : 'passed'
      add(event.type, `${describeEvent(event)} → ${outcome}`)
    }, 0)
  }
  // Passive and capturing: the log never changes what the page does.
  for (const type of [...EVENT_TYPES, 'click']) {
    window.addEventListener(type, listen, { capture: true, passive: true })
  }
  window.addEventListener(
    'scroll',
    () => {
      add('scroll', `page scrolled: y=${Math.round(window.scrollY)}`)
    },
    { passive: true },
  )
  // The stage's own (native) scroll, for the "stage scrolls" line. Scroll
  // events don't bubble; the capture phase sees them.
  document.addEventListener(
    'scroll',
    (event) => {
      if (event.target instanceof Element && event.target.matches(STAGE)) {
        frames.scrolled(event.timeStamp)
        frames.activity()
      }
    },
    { capture: true, passive: true },
  )
  window.visualViewport?.addEventListener('resize', () => {
    add(
      'viewport',
      `page zoom changed: scale=${rounded(window.visualViewport?.scale, 3)}`,
    )
  })
}
