// The crop canvas: an overlay on the centre
// region with the picture, a crop box (corner brackets, edge bars, thirds,
// a dimmed outside, the live size) and a top bar (Cancel, the file name and
// sizes, Undo / Redo, Save). Lazy chunk; EditorOverlay mounts it while core's
// overlay is `editor`, which the Edit panel opens with a session.
//
// Drags and key nudges move the box through refs and requestAnimationFrame,
// writing the DOM directly: no React state per move and no layout reads.
// The store hears about the crop once the pointer lets go, or once the keys
// go quiet, and records it in the session's history then.

import { ActionIcon, Button, Tooltip } from '@mantine/core'
import { useQueryClient } from '@tanstack/react-query'
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useKeyLayer } from '../../core/keymap/layers'
import { useCan } from '../../core/perms'
import { announce } from '../../core/ui/announce'
import {
  AlertIcon,
  CheckIcon,
  CloseIcon,
  RedoIcon,
  UndoIcon,
} from '../../core/ui/icons'
import { prefersReducedMotion } from '../../core/ui/morph'
import { noSelectProps } from '../../core/ui/noSelect'
import { useUrlState } from '../../core/url/useUrlState'
import {
  confirmGif,
  dismissSaveError,
  leaveEditor,
  needsGifWarning,
  saveEdits,
  startOver,
} from './actions'
import classes from './Canvas.module.css'
import { installCanvasKeys } from './keys'
import { Meter } from './Meter'
import {
  composeMotion,
  cssTransform,
  type Motion,
  motionAt,
  type Orientation,
  REST,
  reorientMotion,
  sameOrientation,
} from './reorient'
import {
  canRedo,
  canUndo,
  commit,
  cropSizeText,
  HANDLES,
  type Handle,
  isDirty,
  MIN_CROP_SCREEN_PX,
  oriented,
  output,
  type Rect,
  redo,
  resizedRect,
  type Session,
  setCrop,
  setMinCrop,
  undo,
} from './session'
import { editorStore, setFlushHook, updateSession, useEditor } from './store'

/** Space around the picture. */
const STAGE_PADDING = 48
/** History records a key nudge once the keys are quiet this long. */
const NUDGE_QUIET_MS = 400

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

interface Drag {
  handle: Handle | 'move'
  pointerId: number
  x: number
  y: number
  start: Rect
  lastX: number
  lastY: number
  shift: boolean
  frame: number | null
}

function current(): Session | null {
  return editorStore.getState().session
}

/** A motion token's value (`--dur-3: 220ms`), read from the page. */
function token(element: Element, name: string, fallback: string): string {
  return getComputedStyle(element).getPropertyValue(name).trim() || fallback
}

/** The frame's running turn or flip animation and where it started. */
interface Reorienting {
  animation: Animation
  start: Motion
}

/**
 * Animates the frame by `delta` (reorient.ts): from where the previous
 * orientation showed it to its new layout. The frame holds the picture, the
 * shade and the crop box, so they move as one; `data-reorienting` keeps
 * their own transitions off for the jump. A change during an animation
 * carries on from where the frame is (a half-done flip snaps). Reduced
 * motion: a short fade instead.
 */
function animateReorient(
  root: HTMLElement,
  frame: HTMLElement,
  delta: Motion,
  running: Reorienting | null,
): Reorienting | null {
  // Before anything reads style: the parts' transitions must never start.
  root.setAttribute('data-reorienting', '')
  let start = delta
  if (running) {
    const progress = running.animation.effect?.getComputedTiming().progress
    if (typeof progress === 'number') {
      start = composeMotion(motionAt(running.start, progress), delta) ?? delta
    }
    running.animation.cancel()
  }
  const duration = Number.parseFloat(token(root, '--dur-3', '220ms'))
  const reduced = prefersReducedMotion()
  const animation = reduced
    ? frame.animate([{ opacity: 0.4 }, { opacity: 1 }], {
        duration,
        easing: 'ease-out',
      })
    : frame.animate(
        [{ transform: cssTransform(start) }, { transform: cssTransform(REST) }],
        { duration, easing: token(root, '--ease-standard', 'ease') },
      )
  animation.id = REORIENT
  const done = () => {
    if (!frame.getAnimations().some((other) => other.id === REORIENT)) {
      root.removeAttribute('data-reorienting')
    }
  }
  animation.addEventListener('finish', done)
  animation.addEventListener('cancel', done)
  return reduced ? null : { animation, start }
}

const REORIENT = 'mm-editor-reorient'

function sizeText(rect: Rect): string {
  const session = current()
  return session ? cropSizeText(session, rect) : ''
}

function dimsText(session: Session, crop: Rect = session.crop): string {
  const original = `${session.width} × ${session.height}`
  const preview = { ...session, crop }
  if (!isDirty(preview)) {
    return original
  }
  const out = output(preview)
  return `${original} → ${out.w} × ${out.h}`
}

export default function Canvas() {
  const queryClient = useQueryClient()
  const { session, title, filename, preview, status, error, progress } =
    useEditor(
      useShallow((state) => ({
        session: state.session,
        title: state.title,
        filename: state.filename,
        preview: state.preview,
        status: state.status,
        error: state.error,
        progress: state.progress,
      })),
    )
  const detailMode = useUrlState((state) => state.item !== null)
  const saveAllowed = useCan('edit-image')
  const helpId = useId()
  const rootRef = useRef<HTMLElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const cropRef = useRef<HTMLDivElement>(null)
  const holeRef = useRef<HTMLDivElement>(null)
  const sizeRef = useRef<HTMLSpanElement>(null)
  const dimsRef = useRef<HTMLSpanElement>(null)
  const drag = useRef<Drag | null>(null)
  /** The crop while a drag or nudge hasn't reached the store yet. */
  const live = useRef<Rect | null>(null)
  const nudgeTimer = useRef(0)
  const [stage, setStage] = useState({ w: 0, h: 0 })

  const orientedSize = session ? oriented(session) : { w: 1, h: 1 }
  const scale = Math.max(
    0.0001,
    Math.min(
      (stage.w - STAGE_PADDING * 2) / orientedSize.w,
      (stage.h - STAGE_PADDING * 2) / orientedSize.h,
    ),
  )
  const scaleRef = useRef(scale)
  scaleRef.current = scale

  /** Writes a crop to the DOM: the box, the hole, the size pill, the bar. */
  const paint = useCallback((rect: Rect, factor = scaleRef.current) => {
    const box = {
      left: `${rect.x * factor}px`,
      top: `${rect.y * factor}px`,
      width: `${rect.w * factor}px`,
      height: `${rect.h * factor}px`,
    }
    if (cropRef.current) {
      Object.assign(cropRef.current.style, box)
      cropRef.current.setAttribute(
        'aria-label',
        `Crop area, ${sizeText(rect)} pixels`,
      )
    }
    if (holeRef.current) {
      Object.assign(holeRef.current.style, box)
    }
    if (sizeRef.current) {
      sizeRef.current.textContent = sizeText(rect)
    }
    const session = current()
    if (dimsRef.current && session) {
      dimsRef.current.textContent = dimsText(session, rect)
    }
  }, [])

  // The stage's size: on mount and when the window or panels change.
  useLayoutEffect(() => {
    const element = stageRef.current
    if (!element) {
      return
    }
    const measure = () =>
      setStage({ w: element.clientWidth, h: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // 50 screen px is the smallest crop, in file pixels at this scale.
  const minCrop = MIN_CROP_SCREEN_PX / scale
  const measured = stage.w > 0
  useEffect(() => {
    if (measured) {
      updateSession((value) => setMinCrop(value, minCrop))
    }
  }, [measured, minCrop])

  // The committed crop, whenever it or the scale changes.
  useLayoutEffect(() => {
    if (session && drag.current === null && live.current === null) {
      paint(session.crop, scale)
    }
  }, [session, scale, paint])

  // Turns and flips: the new layout at once, the frame animates (FLIP).
  // Runs after the crop's paint, before the browser styles the change.
  // Another session (Start over, another item) starts without one.
  const placed = useRef<{ orientation: Orientation; token: number } | null>(
    null,
  )
  const reorienting = useRef<Reorienting | null>(null)
  useLayoutEffect(() => {
    if (!session) {
      return
    }
    const next: Orientation = {
      turns: session.turns,
      flipH: session.flipH,
      flipV: session.flipV,
      scale,
    }
    const { token: sessionToken } = editorStore.getState()
    const previous = placed.current
    placed.current = { orientation: next, token: sessionToken }
    const root = rootRef.current
    const frame = frameRef.current
    if (
      previous === null ||
      previous.token !== sessionToken ||
      sameOrientation(previous.orientation, next) ||
      !root?.hasAttribute('data-ready') ||
      !frame
    ) {
      if (previous?.token !== sessionToken) {
        reorienting.current?.animation.cancel()
        reorienting.current = null
      }
      return
    }
    reorienting.current = animateReorient(
      root,
      frame,
      reorientMotion(previous.orientation, next),
      reorienting.current,
    )
  }, [session, scale])

  // No animation on the first paint, only on later changes.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      rootRef.current?.setAttribute('data-ready', '')
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  // Focus goes to the crop box on open.
  useEffect(() => {
    cropRef.current?.focus({ preventScroll: true })
    announce(
      `Editing ${editorStore.getState().title}. Drag the corners to crop.`,
    )
  }, [])

  /** A pending nudge reaches the store now (before undo, save, …). */
  const flushNudge = useCallback(() => {
    window.clearTimeout(nudgeTimer.current)
    const rect = live.current
    if (rect === null) {
      return
    }
    live.current = null
    rootRef.current?.removeAttribute('data-dragging')
    updateSession((value) => commit(setCrop(value, rect)))
  }, [])

  const save = useCallback(() => {
    flushNudge()
    void saveEdits(queryClient)
  }, [flushNudge, queryClient])

  useEffect(() => {
    setFlushHook(flushNudge)
    return () => setFlushHook(null)
  }, [flushNudge])

  const runUndo = useCallback(() => {
    if (editorStore.getState().status !== 'saving') {
      updateSession(undo)
    }
  }, [])

  const runRedo = useCallback(() => {
    if (editorStore.getState().status !== 'saving') {
      updateSession(redo)
    }
  }, [])

  // Like the disabled Cancel button, Esc waits for a save to finish.
  const cancel = useCallback(() => {
    if (editorStore.getState().status !== 'saving') {
      flushNudge()
      leaveEditor()
    }
  }, [flushNudge])

  useKeyLayer('editor', cancel)

  useEffect(
    () => installCanvasKeys({ undo: runUndo, redo: runRedo, save }),
    [runUndo, runRedo, save],
  )

  // Focus returns to the item once the canvas is gone.
  const detailRef = useRef(detailMode)
  detailRef.current = detailMode
  useEffect(() => {
    const id = editorStore.getState().itemId
    return () => {
      window.clearTimeout(nudgeTimer.current)
      requestAnimationFrame(() => {
        const active = document.activeElement
        if (active && active !== document.body && active.isConnected) {
          return
        }
        const target = document.querySelector<HTMLElement>(
          detailRef.current ? '[data-mm-detail]' : `[data-mm-tile="${id}"]`,
        )
        target?.focus({ preventScroll: true })
      })
    }
  }, [])

  // -------------------------------------------------------------------------
  // Pointer
  // -------------------------------------------------------------------------

  const step = useCallback(() => {
    const state = drag.current
    const session = current()
    if (!state || !session) {
      return
    }
    state.frame = null
    const factor = scaleRef.current
    const rect = resizedRect(
      session,
      state.handle,
      state.start,
      (state.lastX - state.x) / factor,
      (state.lastY - state.y) / factor,
      state.shift,
    )
    live.current = rect
    paint(rect)
  }, [paint])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = current()
    if (!session || status === 'saving' || event.button !== 0) {
      return
    }
    event.preventDefault()
    const box = event.currentTarget
    box.focus({ preventScroll: true })
    if (needsGifWarning()) {
      void confirmGif()
      return
    }
    flushNudge()
    box.setPointerCapture(event.pointerId)
    const target = event.target as Element
    const handle =
      (target.closest('[data-handle]')?.getAttribute('data-handle') as
        | Handle
        | undefined) ?? 'move'
    drag.current = {
      handle,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      shift: event.shiftKey,
      start: { ...session.crop },
      frame: null,
    }
    rootRef.current?.setAttribute(
      'data-dragging',
      handle === 'move' ? 'move' : 'resize',
    )
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current
    if (!state || event.pointerId !== state.pointerId) {
      return
    }
    state.lastX = event.clientX
    state.lastY = event.clientY
    state.shift = event.shiftKey
    state.frame ??= requestAnimationFrame(step)
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current
    if (!state || event.pointerId !== state.pointerId) {
      return
    }
    if (state.frame !== null) {
      cancelAnimationFrame(state.frame)
    }
    state.lastX = event.clientX
    state.lastY = event.clientY
    step()
    drag.current = null
    rootRef.current?.removeAttribute('data-dragging')
    const rect = live.current
    live.current = null
    if (rect) {
      updateSession((value) => commit(setCrop(value, rect)))
      announce(`Crop ${sizeText(rect).replace(' × ', ' by ')}`)
    }
  }

  // -------------------------------------------------------------------------
  // Keys on the crop box ([data-mm-local-keys]: the keymap leaves them)
  // -------------------------------------------------------------------------

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.altKey) {
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      cancel()
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      save()
      return
    }
    const arrow = ARROWS[event.key]
    const session = current()
    if (!arrow || !session || status === 'saving') {
      return
    }
    event.preventDefault()
    if (needsGifWarning()) {
      void confirmGif()
      return
    }
    // Steps are screen pixels; Mod resizes from the bottom-right (Cmd on a
    // Mac, where Ctrl+arrows switch spaces).
    const distance = (event.shiftKey ? 10 : 1) / scaleRef.current
    const resize = event.ctrlKey || event.metaKey
    const rect = resizedRect(
      session,
      resize ? 'se' : 'move',
      live.current ?? session.crop,
      arrow[0] * distance,
      arrow[1] * distance,
    )
    live.current = rect
    rootRef.current?.setAttribute('data-dragging', 'keys')
    paint(rect)
    window.clearTimeout(nudgeTimer.current)
    nudgeTimer.current = window.setTimeout(() => {
      flushNudge()
      announce(`Crop ${sizeText(rect).replace(' × ', ' by ')}`)
    }, NUDGE_QUIET_MS)
  }

  // The panel's fields show the committed crop, so a pending nudge mustn't
  // leave them stale. A drag commits when it ends.
  const onBlur = () => {
    if (drag.current === null) {
      flushNudge()
    }
  }

  if (!session) {
    return null
  }

  const dirty = isDirty(session)
  const saving = status === 'saving'
  const saveVerdict = saveAllowed
  const frame = {
    width: orientedSize.w * scale,
    height: orientedSize.h * scale,
  }
  const image = {
    width: session.width * scale,
    height: session.height * scale,
    transform: `translate(-50%, -50%) scale(${session.flipH ? -1 : 1}, ${session.flipV ? -1 : 1}) rotate(${session.turns}deg)`,
  }

  return (
    <section
      ref={rootRef}
      className={classes.editor}
      aria-label={`Editing ${title}`}
      data-mm-editor=''
      data-saving={saving || undefined}
    >
      <div className={classes.bar} {...noSelectProps}>
        <Button
          variant='subtle'
          color='gray'
          size='sm'
          leftSection={<CloseIcon size={16} aria-hidden />}
          onClick={cancel}
          disabled={saving}
          title='Cancel (Esc)'
        >
          Cancel
        </Button>
        <div className={classes.title}>
          <span className={classes.name} title={filename}>
            {filename}
          </span>
          <span
            ref={dimsRef}
            className={classes.dims}
            data-testid='editor-dims'
          />
        </div>
        <BarIcon
          label='Undo'
          shortcut='Ctrl/Cmd+Z'
          disabled={!canUndo(session) || saving}
          onClick={runUndo}
        >
          <UndoIcon size={18} aria-hidden />
        </BarIcon>
        <BarIcon
          label='Redo'
          shortcut='Ctrl/Cmd+Shift+Z'
          disabled={!canRedo(session) || saving}
          onClick={runRedo}
        >
          <RedoIcon size={18} aria-hidden />
        </BarIcon>
        <span className={classes.divider} aria-hidden />
        <Button
          size='sm'
          leftSection={<CheckIcon size={16} aria-hidden />}
          onClick={save}
          disabled={!dirty || saving || !saveVerdict.ok}
          title={saveVerdict.ok ? 'Save (Enter)' : saveVerdict.reason}
          data-testid='editor-save'
        >
          Save
        </Button>
      </div>
      <div ref={stageRef} className={classes.stage} {...noSelectProps}>
        <div ref={frameRef} className={classes.frame} style={frame}>
          <img
            className={classes.image}
            src={preview}
            alt=''
            draggable={false}
            style={image}
          />
          <div className={classes.shade} aria-hidden>
            <div ref={holeRef} className={classes.hole} />
          </div>
          {/* biome-ignore lint/a11y/useSemanticElements: a focusable crop area, not a fieldset */}
          <div
            ref={cropRef}
            className={classes.crop}
            role='group'
            aria-roledescription='crop area'
            aria-label='Crop area'
            aria-describedby={helpId}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the crop area takes focus for its arrow keys
            tabIndex={0}
            data-mm-crop=''
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
          >
            <div className={classes.grid} aria-hidden />
            {HANDLES.map((handle) => (
              <span
                key={handle}
                className={classes.handle}
                data-handle={handle}
                aria-hidden
              />
            ))}
            <span ref={sizeRef} className={classes.size} aria-hidden />
          </div>
        </div>
        {status !== 'idle' && (
          <div className={classes.status}>
            {status === 'saving' ? (
              <SavingCard filename={filename} progress={progress} />
            ) : (
              error && (
                <ErrorCard
                  title={error.title}
                  message={error.message}
                  primary={
                    error.kind === 'failed'
                      ? { label: 'Retry', run: save }
                      : {
                          label: 'Start over',
                          run: () => void startOver(queryClient),
                        }
                  }
                />
              )
            )}
          </div>
        )}
      </div>
      <p id={helpId} className={classes.help} {...noSelectProps}>
        Drag the corners to crop, drag inside to move. <kbd>Shift</kbd> keeps
        the shape. Arrow keys nudge (<kbd>Shift</kbd> ×10, <kbd>Ctrl</kbd> or{' '}
        <kbd>Cmd</kbd> resizes). <kbd>Enter</kbd> saves, <kbd>Esc</kbd> cancels.
      </p>
    </section>
  )
}

function BarIcon({
  label,
  shortcut,
  disabled,
  onClick,
  children,
}: {
  label: string
  shortcut: string
  disabled: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip
      label={`${label} (${shortcut})`}
      openDelay={400}
      withinPortal
      events={{ hover: true, focus: true, touch: false }}
    >
      <ActionIcon
        variant='subtle'
        color='gray'
        size='lg'
        className={classes.barIcon}
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </ActionIcon>
    </Tooltip>
  )
}

function SavingCard({
  filename,
  progress,
}: {
  filename: string
  progress: number | null
}) {
  return (
    <div className={classes.card}>
      <p className={classes.cardTitle}>Saving edits…</p>
      <p className={classes.cardText}>
        Writing {filename} and regenerating its sizes. The URL stays the same.
      </p>
      <Meter value={progress} label='Saving edits' />
    </div>
  )
}

function ErrorCard({
  title,
  message,
  primary,
}: {
  title: string
  message: string
  primary: { label: string; run: () => void }
}) {
  const primaryRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    primaryRef.current?.focus()
  }, [])
  return (
    <div className={classes.card}>
      <p className={classes.cardTitle} data-tone='error'>
        <AlertIcon size={18} aria-hidden />
        {title}
      </p>
      <p className={classes.cardText}>{message}</p>
      <div className={classes.actions}>
        <Button ref={primaryRef} size='xs' onClick={primary.run}>
          {primary.label}
        </Button>
        <Button
          size='xs'
          variant='default'
          onClick={() => {
            dismissSaveError()
            document
              .querySelector<HTMLElement>('[data-mm-crop]')
              ?.focus({ preventScroll: true })
          }}
        >
          Keep editing
        </Button>
      </div>
    </div>
  )
}
