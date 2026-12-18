// The media manager's page never overscrolls vertically.
//
// The app is a fixed-height shell whose regions scroll themselves, so the
// document has nothing to scroll. Still, on the iPad a two-finger scroll
// over the chrome rubber-banded the whole page and could pull to refresh,
// and a tap while the page was still bouncing only stopped the bounce (the
// selection bar's ✕ "did nothing"). Only the y axis: a horizontal
// overscroll is the browser's swipe back.

/** Sets `overscroll-behavior-y: none` on <html> and <body>; returns the undo. */
export function lockPageOverscroll(doc: Document = document): () => void {
  const targets = [doc.documentElement, doc.body]
  const before = targets.map((element) => element.style.overscrollBehaviorY)
  for (const element of targets) element.style.overscrollBehaviorY = 'none'
  return () => {
    targets.forEach((element, index) => {
      element.style.overscrollBehaviorY = before[index] ?? ''
    })
  }
}
