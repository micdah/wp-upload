// The image-edit session: the pending crop, rotation, flips, scale and
// "apply to" of one image, with undo and redo. Pure state and geometry; the
// canvas and the Edit panel draw it, and the editor store holds the current
// one.
//
// Coordinates: `crop` is in *oriented* pixels of the file `url` points to
// (the `-scaled` file for big images), i.e. the picture as it looks on screen
// after the rotation and flips. Rotate and flip therefore act in screen
// space ("Flip H" mirrors what you see), and the crop rectangle turns and
// mirrors with the picture. The canvas shows a ≤ 1536 px rendition and maps
// screen pixels to file pixels with its own scale; nothing here knows it.
//
// Every operation returns a new session; nothing is mutated.

import type { EditTarget, RotateAngle } from '../../../../../shared/constants'
import type { EditOp, EditRequest } from '../../../../../shared/schemas'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export const RATIOS = [
  { key: 'free', label: 'Free', value: null },
  { key: 'original', label: 'Original', value: null },
  { key: '1:1', label: '1:1', value: 1 },
  { key: '4:3', label: '4:3', value: 4 / 3 },
  { key: '3:2', label: '3:2', value: 3 / 2 },
  { key: '16:9', label: '16:9', value: 16 / 9 },
] as const
export type RatioKey = (typeof RATIOS)[number]['key']

export const APPLY_TO: readonly {
  value: EditTarget
  label: string
  hint: string
}[] = [
  {
    value: 'all',
    label: 'All image sizes',
    hint: 'The full image and every thumbnail.',
  },
  {
    value: 'thumbnail',
    label: 'Thumbnail only',
    hint: 'Art-direct the small square crop used in lists and grids. The full image stays as it is.',
  },
  {
    value: 'nothumb',
    label: 'All sizes except thumbnail',
    hint: 'Keeps the current thumbnail crop.',
  },
]

/** The smallest crop on screen; the canvas turns it into file pixels. */
export const MIN_CROP_SCREEN_PX = 50

/** What history records: everything the user can change. */
export interface Geometry {
  /** Display rotation in degrees, unbounded so CSS animates the short way. */
  turns: number
  flipH: boolean
  flipV: boolean
  crop: Rect
  ratio: RatioKey
  /** Fixed ratios are used upright (3:4) rather than wide (4:3). */
  portrait: boolean
  /** null: output at the crop size; else a factor below 1 (scale follows the crop). */
  scale: number | null
  applyTo: EditTarget
}

export interface Session extends Geometry {
  /** Of the file `url` points to. */
  width: number
  height: number
  /** The smallest crop side in file pixels (50 screen px at the canvas's scale). */
  minCrop: number
  history: readonly Geometry[]
  index: number
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function initialGeometry(width: number, height: number): Geometry {
  return {
    turns: 0,
    flipH: false,
    flipV: false,
    crop: { x: 0, y: 0, w: width, h: height },
    ratio: 'free',
    portrait: height > width,
    scale: null,
    applyTo: 'all',
  }
}

export function createSession(width: number, height: number): Session {
  const geometry = initialGeometry(width, height)
  return {
    ...geometry,
    width,
    height,
    minCrop: Math.min(MIN_CROP_SCREEN_PX, width, height),
    history: [geometry],
    index: 0,
  }
}

// ---------------------------------------------------------------------------
// Derived values
// ---------------------------------------------------------------------------

/** The display rotation, 0–270. */
export function rotation(session: Geometry): number {
  return ((session.turns % 360) + 360) % 360
}

/** The picture's size as it looks on screen. */
export function oriented(session: Session): { w: number; h: number } {
  return rotation(session) % 180
    ? { w: session.height, h: session.width }
    : { w: session.width, h: session.height }
}

/** Width / height of the chosen ratio, or null for Free. */
export function ratioValue(
  session: Session,
  key: RatioKey = session.ratio,
): number | null {
  if (key === 'free') {
    return null
  }
  if (key === 'original') {
    const { w, h } = oriented(session)
    return w / h
  }
  const value = RATIOS.find((ratio) => ratio.key === key)?.value ?? 1
  return value === 1 ? 1 : session.portrait ? 1 / value : value
}

export function cropSize(session: Session): { w: number; h: number } {
  const { w, h } = roundedCrop(session)
  return { w, h }
}

/** The saved image's size: the crop, scaled. */
export function output(session: Session): { w: number; h: number } {
  const crop = cropSize(session)
  if (session.scale === null) {
    return crop
  }
  return {
    w: Math.max(1, Math.round(crop.w * session.scale)),
    h: Math.max(1, Math.round(crop.h * session.scale)),
  }
}

/**
 * Rotation and flips as one rotation then an optional horizontal mirror
 * (what the screen shows is mirror ∘ rotate). Both flips are a half turn;
 * a vertical flip is a horizontal one after a half turn.
 */
export function orientation(session: Geometry): {
  angle: 0 | RotateAngle
  mirror: boolean
} {
  let angle = rotation(session)
  if (session.flipV) {
    angle = (angle + 180) % 360
  }
  return {
    angle: angle as 0 | RotateAngle,
    mirror: session.flipH !== session.flipV,
  }
}

/**
 * The crop in whole pixels: each edge rounded on its own (so a box against
 * the picture's edge stays there), inside the picture and at least 1 px.
 */
export function roundedCrop(session: Session): Rect {
  const { w: width, h: height } = oriented(session)
  const { crop } = session
  const x = clamp(Math.round(crop.x), 0, width - 1)
  const y = clamp(Math.round(crop.y), 0, height - 1)
  const right = clamp(Math.round(crop.x + crop.w), x + 1, width)
  const bottom = clamp(Math.round(crop.y + crop.h), y + 1, height)
  return { x, y, w: right - x, h: bottom - y }
}

/** "W × H" of a crop as the W and H fields show it. */
export function cropSizeText(session: Session, rect: Rect = session.crop) {
  const { w, h } = roundedCrop({ ...session, crop: rect })
  return `${w} × ${h}`
}

function isFullCrop(session: Session): boolean {
  const { w, h } = oriented(session)
  const crop = roundedCrop(session)
  return crop.x === 0 && crop.y === 0 && crop.w === w && crop.h === h
}

/** The output differs from the crop, so a `scale` is sent. */
function scaled(session: Session): boolean {
  const crop = cropSize(session)
  const out = output(session)
  return out.w < crop.w || out.h < crop.h
}

/** The image would change on save. "Apply to" alone changes nothing. */
export function isDirty(session: Session | null): boolean {
  if (!session) {
    return false
  }
  const { angle, mirror } = orientation(session)
  return angle !== 0 || mirror || !isFullCrop(session) || scaled(session)
}

export function canUndo(session: Session | null): boolean {
  return session !== null && session.index > 0
}

export function canRedo(session: Session | null): boolean {
  return session !== null && session.index < session.history.length - 1
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

function snapshot(session: Session): Geometry {
  const { turns, flipH, flipV, crop, ratio, portrait, scale, applyTo } = session
  return {
    turns,
    flipH,
    flipV,
    crop: { ...crop },
    ratio,
    portrait,
    scale,
    applyTo,
  }
}

function sameGeometry(a: Geometry, b: Geometry): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Records the current state, unless it is what history already holds. */
export function commit(session: Session): Session {
  const next = snapshot(session)
  const current = session.history[session.index]
  if (current && sameGeometry(current, next)) {
    return session
  }
  const history = [...session.history.slice(0, session.index + 1), next]
  return { ...session, history, index: history.length - 1 }
}

function restore(session: Session, index: number): Session {
  const geometry = session.history[index]
  if (!geometry) {
    return session
  }
  return { ...session, ...geometry, crop: { ...geometry.crop }, index }
}

export function undo(session: Session): Session {
  return canUndo(session) ? restore(session, session.index - 1) : session
}

export function redo(session: Session): Session {
  return canRedo(session) ? restore(session, session.index + 1) : session
}

// ---------------------------------------------------------------------------
// Operations (each one recorded)
// ---------------------------------------------------------------------------

/**
 * Turns the picture 90° in screen space (1 clockwise, -1 counter-clockwise).
 * With exactly one flip on, the inner rotation runs the other way
 * (flip ∘ rotate = rotate⁻¹ ∘ flip).
 */
export function rotate(session: Session, direction: 1 | -1): Session {
  const { w: width, h: height } = oriented(session)
  const { x, y, w, h } = session.crop
  const mirrored = session.flipH !== session.flipV
  return commit({
    ...session,
    turns: session.turns + (mirrored ? -direction : direction) * 90,
    crop:
      direction > 0
        ? { x: height - (y + h), y: x, w: h, h: w }
        : { x: y, y: width - (x + w), w: h, h: w },
    portrait: !session.portrait,
  })
}

/** Mirrors the picture as seen on screen. */
export function flip(session: Session, axis: 'h' | 'v'): Session {
  const { w: width, h: height } = oriented(session)
  const crop = { ...session.crop }
  if (axis === 'h') {
    crop.x = width - (crop.x + crop.w)
  } else {
    crop.y = height - (crop.y + crop.h)
  }
  return commit({
    ...session,
    flipH: axis === 'h' ? !session.flipH : session.flipH,
    flipV: axis === 'v' ? !session.flipV : session.flipV,
    crop,
  })
}

/**
 * The largest box of `ratio` that fits the picture, centred on the crop's
 * centre and nudged back inside.
 */
export function fitRatio(session: Session, ratio: number): Rect {
  const { w: width, h: height } = oriented(session)
  const crop = session.crop
  const w = Math.min(width, height * ratio)
  const h = w / ratio
  const cx = crop.x + crop.w / 2
  const cy = crop.y + crop.h / 2
  return {
    x: clamp(cx - w / 2, 0, width - w),
    y: clamp(cy - h / 2, 0, height - h),
    w,
    h,
  }
}

export function setRatio(session: Session, key: RatioKey): Session {
  let next: Session = { ...session, ratio: key }
  if (key === 'original') {
    const { w, h } = oriented(session)
    next = { ...next, portrait: h > w }
  }
  const ratio = ratioValue(next)
  if (ratio) {
    next = { ...next, crop: fitRatio(next, ratio) }
  }
  return commit(next)
}

/** Portrait ↔ landscape for the fixed ratios. */
export function togglePortrait(session: Session): Session {
  let next: Session = { ...session, portrait: !session.portrait }
  const ratio = ratioValue(next)
  if (ratio) {
    next = { ...next, crop: fitRatio(next, ratio) }
  }
  return commit(next)
}

/** A typed crop size: keeps the centre, the ratio and the picture's bounds. */
export function setCropSize(
  session: Session,
  axis: 'w' | 'h',
  value: number,
): Session {
  const { w: width, h: height } = oriented(session)
  const crop = session.crop
  const ratio = ratioValue(session)
  let w = axis === 'w' ? value : crop.w
  let h = axis === 'h' ? value : crop.h
  if (ratio) {
    if (axis === 'w') {
      h = w / ratio
    } else {
      w = h * ratio
    }
  }
  const min = Math.min(session.minCrop, width, height)
  if (ratio) {
    const shrink = Math.min(1, width / w, height / h)
    w = Math.max(min, w * shrink)
    h = Math.max(min, h * shrink)
  } else {
    w = clamp(w, min, width)
    h = clamp(h, min, height)
  }
  const cx = crop.x + crop.w / 2
  const cy = crop.y + crop.h / 2
  return commit({
    ...session,
    crop: {
      x: clamp(cx - w / 2, 0, width - w),
      y: clamp(cy - h / 2, 0, height - h),
      w,
      h,
    },
  })
}

/** A typed crop position (the left or top edge): keeps the size, inside the picture. */
export function setCropPosition(
  session: Session,
  axis: 'x' | 'y',
  value: number,
): Session {
  const { w: width, h: height } = oriented(session)
  const crop = session.crop
  return commit({
    ...session,
    crop:
      axis === 'x'
        ? { ...crop, x: clamp(value, 0, width - crop.w) }
        : { ...crop, y: clamp(value, 0, height - crop.h) },
  })
}

/** A live crop while dragging or nudging; commit() records it. */
export function setCrop(session: Session, rect: Rect): Session {
  return { ...session, crop: rect }
}

/** Back to the untouched image (recorded, so Undo brings the edits back). */
export function resetAll(session: Session): Session {
  return commit({
    ...session,
    ...initialGeometry(session.width, session.height),
    applyTo: session.applyTo,
  })
}

/**
 * A typed output size. Down only and always proportional (WordPress can't
 * do either otherwise), so it is stored as a factor of the crop.
 */
export function setScale(
  session: Session,
  axis: 'w' | 'h',
  value: number,
): Session {
  const crop = cropSize(session)
  const side = crop[axis]
  const factor = clamp(value / side, 1 / side, 1)
  const unchanged = Math.round(side * factor) >= side
  return commit({ ...session, scale: unchanged ? null : factor })
}

export function setApplyTo(session: Session, applyTo: EditTarget): Session {
  return commit({ ...session, applyTo })
}

/** The canvas's scale changed: 50 screen px in file pixels. */
export function setMinCrop(session: Session, minCrop: number): Session {
  const { w, h } = oriented(session)
  const next = Math.max(1, Math.min(minCrop, w, h))
  return next === session.minCrop ? session : { ...session, minCrop: next }
}

// ---------------------------------------------------------------------------
// Dragging and nudging the crop box
// ---------------------------------------------------------------------------

export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const
export type Handle = (typeof HANDLES)[number]

/**
 * `start` moved (`move`) or resized from a handle by (dx, dy) file pixels:
 * the opposite edge or corner stays, the ratio (chosen, or `keepShape`'s
 * starting one) holds, and the box stays inside the picture and at least
 * `minCrop` on each side.
 */
export function resizedRect(
  session: Session,
  handle: Handle | 'move',
  start: Rect,
  dx: number,
  dy: number,
  keepShape = false,
): Rect {
  const { w: width, h: height } = oriented(session)
  const min = Math.min(session.minCrop, width, height)
  const ratio = ratioValue(session) ?? (keepShape ? start.w / start.h : null)
  if (handle === 'move') {
    return {
      ...start,
      x: clamp(start.x + dx, 0, width - start.w),
      y: clamp(start.y + dy, 0, height - start.h),
    }
  }
  const west = handle.includes('w')
  const east = handle.includes('e')
  const north = handle.includes('n')
  const south = handle.includes('s')
  let left = start.x
  let top = start.y
  let right = start.x + start.w
  let bottom = start.y + start.h
  if (west) left = clamp(left + dx, 0, right - min)
  if (east) right = clamp(right + dx, left + min, width)
  if (north) top = clamp(top + dy, 0, bottom - min)
  if (south) bottom = clamp(bottom + dy, top + min, height)
  if (!ratio) {
    return { x: left, y: top, w: right - left, h: bottom - top }
  }
  const horizontal = west || east
  const vertical = north || south
  let w = right - left
  let h = bottom - top
  if (horizontal && vertical) {
    // A corner follows the side that changed more (relatively), then fits
    // the bounds and the minimum.
    const changeW = Math.abs(w - start.w) / start.w
    const changeH = Math.abs(h - start.h) / start.h
    if (changeW >= changeH) {
      h = w / ratio
    } else {
      w = h * ratio
    }
    const grow = Math.max(1, min / w, min / h)
    w *= grow
    h *= grow
    const anchorX = west ? right : left
    const anchorY = north ? bottom : top
    const fit = Math.min(
      1,
      (west ? anchorX : width - anchorX) / w,
      (north ? anchorY : height - anchorY) / h,
    )
    w *= fit
    h *= fit
    return {
      x: west ? anchorX - w : anchorX,
      y: north ? anchorY - h : anchorY,
      w,
      h,
    }
  }
  if (horizontal) {
    // A side handle grows the other axis around the centre.
    h = w / ratio
    const anchorX = west ? right : left
    const centreY = start.y + start.h / 2
    const fit = Math.min(
      1,
      (west ? anchorX : width - anchorX) / w,
      (2 * Math.min(centreY, height - centreY)) / h,
    )
    w *= fit
    h *= fit
    return { x: west ? anchorX - w : anchorX, y: centreY - h / 2, w, h }
  }
  w = h * ratio
  const anchorY = north ? bottom : top
  const centreX = start.x + start.w / 2
  const fit = Math.min(
    1,
    (north ? anchorY : height - anchorY) / h,
    (2 * Math.min(centreX, width - centreX)) / w,
  )
  w *= fit
  h *= fit
  return { x: centreX - w / 2, y: north ? anchorY - h : anchorY, w, h }
}

// ---------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------

/**
 * The recipe for `POST items/:id/edit`: rotate and
 * flip, then crop, then scale; whole pixels of the file `url` points to.
 * A scale is proportional within 1 px because both sides come from one
 * factor of the rounded crop.
 */
export function toEditRequest(
  session: Session,
  expectedModified: string,
): EditRequest {
  const ops: EditOp[] = []
  const { angle, mirror } = orientation(session)
  if (angle !== 0) {
    ops.push({ op: 'rotate', angle })
  }
  if (mirror) {
    ops.push({ op: 'flipH' })
  }
  const crop = roundedCrop(session)
  if (!isFullCrop(session)) {
    ops.push({
      op: 'crop',
      x: crop.x,
      y: crop.y,
      width: crop.w,
      height: crop.h,
    })
  }
  const request: EditRequest = {
    ops,
    applyTo: session.applyTo,
    expectedModified,
  }
  if (scaled(session)) {
    const out = output(session)
    request.scale = { width: out.w, height: out.h }
  }
  return request
}
