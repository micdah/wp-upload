// A turn or flip moves the picture and the crop as one: the canvas lays the
// frame out in its new orientation at once and animates the whole frame
// (picture, shade and crop box) from where it was (FLIP). This is the math.
//
// The start is kept as numbers, `rotate(angle) scale(sx, sy)`, not as a
// matrix: CSS interpolates a matrix the short way round, so a quick third
// turn (270° still to go) would spin backwards; per-function keyframes keep
// the winding, and a flip squashes through 0 instead of spinning.

export interface Orientation {
  turns: number
  flipH: boolean
  flipV: boolean
  /** screen pixels per file pixel */
  scale: number
}

/** The frame's `rotate(angle deg) scale(sx, sy)` about its centre. */
export interface Motion {
  angle: number
  sx: number
  sy: number
}

export const REST: Motion = { angle: 0, sx: 1, sy: 1 }

export function sameOrientation(a: Orientation, b: Orientation): boolean {
  return a.turns === b.turns && a.flipH === b.flipH && a.flipV === b.flipV
}

/**
 * The frame's transform that shows the new layout where the old one was.
 * The image is `scale(flips) rotate(turns)` at the layout's scale, so this is
 * k·F₀·R(t₀−t₁)·F₁ = k·R(±(t₀−t₁))·F₀F₁, the sign flipped by one flip in F₀.
 */
export function reorientMotion(
  previous: Orientation,
  next: Orientation,
): Motion {
  const ratio = previous.scale / next.scale
  const mirrored = previous.flipH !== previous.flipV
  const fx = previous.flipH === next.flipH ? 1 : -1
  const fy = previous.flipV === next.flipV ? 1 : -1
  return {
    angle: (mirrored ? -1 : 1) * (previous.turns - next.turns),
    sx: ratio * fx,
    sy: ratio * fy,
  }
}

/** Where an animation from `start` to REST is at `progress` (eased, 0–1). */
export function motionAt(start: Motion, progress: number): Motion {
  return {
    angle: start.angle * (1 - progress) || 0,
    sx: start.sx + (1 - start.sx) * progress,
    sy: start.sy + (1 - start.sy) * progress,
  }
}

/**
 * `current` followed by `next` (current · next) as one Motion, so a change
 * during an animation carries on from where the frame is. Null while a flip
 * is half done (the scale isn't uniform): the caller snaps instead.
 */
export function composeMotion(current: Motion, next: Motion): Motion | null {
  const same = Math.abs(current.sx - current.sy) < 1e-6
  const opposite = Math.abs(current.sx + current.sy) < 1e-6
  if (!same && !opposite) {
    return null
  }
  // S(a, ±a)·R(θ) = R(±θ)·S(a, ±a).
  return {
    angle: current.angle + (same ? next.angle : -next.angle),
    sx: current.sx * next.sx,
    sy: current.sy * next.sy,
  }
}

export function cssTransform({ angle, sx, sy }: Motion): string {
  return `rotate(${angle}deg) scale(${sx}, ${sy})`
}
