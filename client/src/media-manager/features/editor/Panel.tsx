// The Edit tab's body (inspector.md §6), registered with the inspector's
// registerEditPanel(): the session's tools for one raster image the user
// may edit (which also opens the canvas), file maintenance, and every other
// state (nothing targeted, several items, SVG, other kinds, PDF, not
// allowed, in the Trash). Lazy chunk.

import { dropTargetForExternal } from '@atlaskit/pragmatic-drag-and-drop/adapter/drop-target-for-external'
import { containsFiles } from '@atlaskit/pragmatic-drag-and-drop/utils/contains-files'
import { getFiles } from '@atlaskit/pragmatic-drag-and-drop/utils/get-files'
import { Button, TextInput } from '@mantine/core'
import { useQueryClient } from '@tanstack/react-query'
import {
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { LibraryItemFull } from '../../../../../shared/library-api'
import { useItem } from '../../core/collection/hooks'
import { chunkIds, useItemChunks } from '../../core/data/items'
import { useCan } from '../../core/perms'
import { coreStore, useCore } from '../../core/state'
import { plural } from '../../core/ui/announce'
import { urlStore } from '../../core/url/useUrlState'
import { setEditUnsaved } from '../inspector/bridge'
import {
  canRegenerate,
  guardedChange,
  isPdf,
  leaveEditor,
  leaveGuard,
  regenerate,
  replaceFile,
  restoreOriginal,
  urlGuard,
} from './actions'
import { subtypeOf } from './format'
import {
  CropIcon,
  DimensionsIcon,
  FlipHIcon,
  FlipVIcon,
  InfoIcon,
  LockIcon,
  RegenerateIcon,
  ReplaceIcon,
  RotateLeftIcon,
  RotateRightIcon,
  UndoIcon,
} from './icons'
import { Meter } from './Meter'
import classes from './Panel.module.css'
import {
  APPLY_TO,
  cropSize,
  flip,
  isDirty,
  oriented,
  output,
  RATIOS,
  type RatioKey,
  resetAll,
  rotate,
  roundedCrop,
  type Session,
  setApplyTo,
  setCropPosition,
  setCropSize,
  setRatio,
  setScale,
  togglePortrait,
} from './session'
import {
  beginSession,
  clearSession,
  editorStore,
  type Task,
  taskFor,
  updateSession,
  useEditor,
  useTasks,
} from './store'
import { previousInspectorTab } from './tabs'

const PROMISE = 'Saved in place — same file, same URL.'

export default function EditTab({ ids }: { ids: readonly number[] }) {
  if (ids.length === 0) {
    return <NothingTargeted />
  }
  if (ids.length > 1) {
    return <Several ids={ids} />
  }
  return <One id={ids[0] as number} />
}

function NothingTargeted() {
  return (
    <div className={classes.panel}>
      <div className={classes.empty}>
        <CropIcon
          size={32}
          stroke={1.5}
          className={classes.emptyArt}
          aria-hidden
        />
        <p>Select an image to crop, rotate, flip or scale it.</p>
        <p className={classes.hint}>
          Edits are saved in place: the file keeps its URL, so every post using
          it updates. You can always restore the original.
        </p>
      </div>
    </div>
  )
}

function Heading({ title, sub }: { title: string; sub: ReactNode }) {
  return (
    <div>
      <h3 className={classes.heading}>{title}</h3>
      <p className={classes.sub}>{sub}</p>
    </div>
  )
}

function Notice({
  children,
  lock = false,
}: {
  children: ReactNode
  lock?: boolean
}) {
  const Icon = lock ? LockIcon : InfoIcon
  return (
    <p
      className={lock ? classes.lock : classes.notice}
      data-testid={lock ? 'lock-notice' : undefined}
    >
      <Icon size={16} aria-hidden />
      <span>{children}</span>
    </p>
  )
}

// ---------------------------------------------------------------------------
// Several items
// ---------------------------------------------------------------------------

function Several({ ids }: { ids: readonly number[] }) {
  const queryClient = useQueryClient()
  const tasks = useTasks((state) => state.tasks)
  const chunks = useMemo(() => chunkIds(ids), [ids])
  const { items } = useItemChunks(chunks, 'tile')
  const images = useMemo(
    () =>
      ids.flatMap((id) => {
        const item = items.get(id)
        return item?.kind === 'image' ? [item] : []
      }),
    [ids, items],
  )
  const editable = images.filter((item) => item.perms.edit && !item.trash)
  const first = editable[0] ?? null
  const regenerable = images.filter((item) => canRegenerate(item).ok)
  const task = taskFor(
    tasks,
    regenerable.map((item) => item.id),
  )
  const general = useCan('regenerate')
  return (
    <div className={classes.panel}>
      <Heading
        title='Edit image'
        sub={`${plural(ids.length, 'item')} selected`}
      />
      <Notice>Crop, rotate and flip work on one image at a time.</Notice>
      {first ? (
        <Button
          variant='default'
          size='xs'
          leftSection={<CropIcon size={16} aria-hidden />}
          style={{ alignSelf: 'flex-start' }}
          onClick={() => coreStore.getState().selectOnly(first.id)}
        >
          Edit “{first.title || first.filename}”
        </Button>
      ) : (
        <p className={classes.hint}>
          None of the selected items is an image you can edit.
        </p>
      )}
      {images.length > 0 && (
        <section className={classes.section} aria-labelledby={`${ids[0]}-all`}>
          <h4 className={classes.sectionTitle} id={`${ids[0]}-all`}>
            All {plural(images.length, 'image')}
          </h4>
          {task && task.ids.length > 1 ? (
            <TaskProgress task={task} />
          ) : (
            <div className={classes.maint}>
              <Button
                variant='default'
                size='xs'
                leftSection={<RegenerateIcon size={16} aria-hidden />}
                disabled={regenerable.length === 0 || task !== null}
                onClick={() => void regenerate(queryClient, regenerable)}
              >
                Regenerate thumbnails ({regenerable.length.toLocaleString('en')}
                )
              </Button>
              <p className={classes.hint}>
                {general.ok
                  ? `Rebuilds every size of ${plural(regenerable.length, 'image')} from the full images.`
                  : `${general.reason}.`}
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// One item
// ---------------------------------------------------------------------------

function One({ id }: { id: number }) {
  const { item } = useItem(id, 'full')
  const editing = useEditor(
    (state) => state.itemId === id && state.session !== null,
  )
  const mimes = useCore((state) => state.bootstrap?.site?.imageEditor.mimes)
  const verdict = useCan('edit-image', item ?? undefined)
  if (!item) {
    return <p className={classes.sub}>Loading…</p>
  }
  if (item.trash) {
    return <Trashed item={item} />
  }
  if (!item.perms.edit) {
    return <NotAllowed item={item} />
  }
  const raster =
    item.kind === 'image' &&
    (mimes?.includes(item.mime) ?? false) &&
    item.width > 0 &&
    item.height > 0
  if (!raster) {
    return <NotRaster item={item} />
  }
  if (editing || verdict.ok) {
    return <EditableImage key={item.id} item={item} />
  }
  return (
    <div className={classes.panel}>
      <Heading title='Edit image' sub={`${item.width} × ${item.height}`} />
      <Notice>
        {verdict.ok ? null : `Editing is unavailable: ${verdict.reason}.`}
      </Notice>
      <FileSection item={item} dirty={false} />
    </div>
  )
}

function Trashed({ item }: { item: LibraryItemFull }) {
  return (
    <div className={classes.panel}>
      <Heading title='Edit image' sub={item.filename} />
      <Notice>
        This item is in the Trash, so editing is unavailable. Restore it to edit
        it.
      </Notice>
    </div>
  )
}

function NotAllowed({ item }: { item: LibraryItemFull }) {
  const name = item.author.name || 'someone else'
  return (
    <div className={classes.panel}>
      <Heading
        title='Edit image'
        sub={
          item.width > 0
            ? `${item.width} × ${item.height} · uploaded by ${name}`
            : `Uploaded by ${name}`
        }
      />
      <Notice lock>
        Uploaded by {name}. You can view but not edit media uploaded by others
        (Author role). Ask {item.author.name || 'them'} or an Editor to crop or
        replace it.
      </Notice>
      <ul className={classes.unavailable} aria-label='Unavailable tools'>
        <li>
          <CropIcon size={14} aria-hidden />
          Crop and aspect ratio
        </li>
        <li>
          <RotateRightIcon size={14} aria-hidden />
          Rotate and flip
        </li>
        <li>
          <DimensionsIcon size={14} aria-hidden />
          Scale
        </li>
        <li>
          <ReplaceIcon size={14} aria-hidden />
          Replace file
        </li>
      </ul>
    </div>
  )
}

function NotRaster({ item }: { item: LibraryItemFull }) {
  const kind =
    item.kind === 'svg'
      ? 'svg'
      : item.kind === 'image'
        ? 'unsupported'
        : 'other'
  const noun = isPdf(item)
    ? 'PDF'
    : item.kind === 'video'
      ? 'video'
      : item.kind === 'audio'
        ? 'audio file'
        : item.kind === 'archive'
          ? 'archive'
          : 'file'
  return (
    <div className={classes.panel}>
      <Heading
        title='Edit image'
        sub={`${subtypeOf(item.mime)} · ${item.filename}`}
      />
      <Notice>
        {kind === 'svg'
          ? 'SVG is a vector format: it has no pixels to crop or rotate, and WordPress doesn’t make sizes of it. Edit it in a vector app, then replace the file here.'
          : kind === 'unsupported'
            ? `This site can’t edit ${subtypeOf(item.mime)} images. You can still replace the file.`
            : `Crop, rotate and flip are for images (JPEG, PNG, WebP, AVIF). You can still replace this ${noun}${isPdf(item) ? ' or regenerate its preview' : ''}.`}
      </Notice>
      <FileSection item={item} dirty={false} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// The session (one editable raster image)
// ---------------------------------------------------------------------------

function EditableImage({ item }: { item: LibraryItemFull }) {
  const latest = useRef(item)
  latest.current = item
  const { session, base, status, active } = useEditor(
    useShallow((state) => ({
      session: state.itemId === item.id ? state.session : null,
      base: state.base,
      status: state.status,
      active: state.itemId === item.id && state.session !== null,
    })),
  )
  const overlay = useCore((state) => state.overlay)
  const dirty = isDirty(session)

  // The session lives while this panel shows the item: it opens the canvas,
  // and its leave guards ask before unsaved edits are dropped.
  // biome-ignore lint/correctness/useExhaustiveDependencies: one session per item id
  useEffect(() => {
    beginSession(latest.current, previousInspectorTab())
    const core = coreStore.getState()
    core.setEditLeaveGuard(leaveGuard)
    const removeUrlGuard = urlStore().guard(urlGuard)
    core.openOverlay('editor')
    return () => {
      removeUrlGuard()
      clearSession()
      const after = coreStore.getState()
      if (after.editLeaveGuard === leaveGuard) {
        after.setEditLeaveGuard(null)
      }
      after.closeOverlay('editor')
      setEditUnsaved(false)
    }
  }, [item.id])

  useEffect(() => {
    setEditUnsaved(dirty)
  }, [dirty])

  // While nothing is changed, the session follows the item (a regenerate,
  // a replace or a change elsewhere gives it a new `modifiedAt`).
  useEffect(() => {
    if (active && !dirty && status === 'idle' && item.modifiedAt !== base) {
      beginSession(item, editorStore.getState().returnTab)
    }
  }, [active, dirty, status, item, base])

  // Something else closed the canvas (a folder change): the session goes.
  const opened = useRef(false)
  useEffect(() => {
    if (overlay === 'editor') {
      opened.current = true
    } else if (opened.current) {
      opened.current = false
      clearSession()
      leaveEditor()
    }
  }, [overlay])

  if (!session) {
    return <p className={classes.sub}>Loading…</p>
  }
  return (
    <div className={classes.panel}>
      <SessionTools
        item={item}
        session={session}
        saving={status === 'saving'}
      />
      <FileSection item={item} dirty={dirty} />
    </div>
  )
}

function change(apply: (session: Session) => Session): void {
  guardedChange(() => updateSession(apply))
}

function SessionTools({
  item,
  session,
  saving,
}: {
  item: LibraryItemFull
  session: Session
  saving: boolean
}) {
  const ids = useId()
  const crop = cropSize(session)
  const at = roundedCrop(session)
  const picture = oriented(session)
  // A crop as wide (or tall) as the picture has nowhere to move that way.
  const fullWidth = at.w >= picture.w
  const fullHeight = at.h >= picture.h
  const out = output(session)
  const dirty = isDirty(session)
  const swappable = !['free', '1:1', 'original'].includes(session.ratio)
  return (
    <>
      <Heading
        title='Crop & rotate'
        sub={
          dirty
            ? `${item.width} × ${item.height} → ${out.w} × ${out.h}`
            : `${item.width} × ${item.height}`
        }
      />
      <section className={classes.section} aria-labelledby={`${ids}-ratio`}>
        <h4 className={classes.sectionTitle} id={`${ids}-ratio`}>
          Aspect ratio
        </h4>
        {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a fieldset */}
        <div
          className={classes.chips}
          role='group'
          aria-labelledby={`${ids}-ratio`}
        >
          {RATIOS.map((ratio) => (
            <button
              key={ratio.key}
              type='button'
              className={classes.chip}
              aria-pressed={session.ratio === ratio.key}
              disabled={saving}
              onClick={() =>
                change((value) => setRatio(value, ratio.key as RatioKey))
              }
            >
              {ratio.label}
            </button>
          ))}
        </div>
        <div className={classes.row}>
          <NumberField
            label='W'
            name='W, crop width in pixels'
            value={crop.w}
            disabled={saving}
            onCommit={(value) =>
              change((current) => setCropSize(current, 'w', value))
            }
          />
          <span className={classes.times} aria-hidden>
            ×
          </span>
          <NumberField
            label='H'
            name='H, crop height in pixels'
            value={crop.h}
            disabled={saving}
            onCommit={(value) =>
              change((current) => setCropSize(current, 'h', value))
            }
          />
          <button
            type='button'
            className={classes.iconButton}
            aria-label='Portrait orientation'
            aria-pressed={session.portrait}
            title='Swap orientation (portrait / landscape)'
            disabled={!swappable || saving}
            onClick={() => change(togglePortrait)}
          >
            <DimensionsIcon size={18} aria-hidden />
          </button>
        </div>
        <div className={classes.row}>
          <NumberField
            label='X'
            name='X, crop left edge in pixels'
            value={at.x}
            min={0}
            disabled={saving || fullWidth}
            reason={fullWidth ? 'Full width' : null}
            onCommit={(value) =>
              change((current) => setCropPosition(current, 'x', value))
            }
          />
          {/* Keeps X and Y under W and H. */}
          <span className={`${classes.times} ${classes.spacer}`} aria-hidden>
            ×
          </span>
          <NumberField
            label='Y'
            name='Y, crop top edge in pixels'
            value={at.y}
            min={0}
            disabled={saving || fullHeight}
            reason={fullHeight ? 'Full height' : null}
            onCommit={(value) =>
              change((current) => setCropPosition(current, 'y', value))
            }
          />
          <span
            className={`${classes.iconButton} ${classes.spacer}`}
            aria-hidden
          />
        </div>
      </section>
      <section className={classes.section} aria-labelledby={`${ids}-rotate`}>
        <h4 className={classes.sectionTitle} id={`${ids}-rotate`}>
          Rotate &amp; flip
        </h4>
        <div className={classes.tools}>
          <Tool
            label='Left'
            name='Rotate left'
            disabled={saving}
            onClick={() => change((value) => rotate(value, -1))}
          >
            <RotateLeftIcon size={18} aria-hidden />
          </Tool>
          <Tool
            label='Right'
            name='Rotate right'
            disabled={saving}
            onClick={() => change((value) => rotate(value, 1))}
          >
            <RotateRightIcon size={18} aria-hidden />
          </Tool>
          <Tool
            label='Flip H'
            name='Flip H (horizontal)'
            pressed={session.flipH}
            disabled={saving}
            onClick={() => change((value) => flip(value, 'h'))}
          >
            <FlipHIcon size={18} aria-hidden />
          </Tool>
          <Tool
            label='Flip V'
            name='Flip V (vertical)'
            pressed={session.flipV}
            disabled={saving}
            onClick={() => change((value) => flip(value, 'v'))}
          >
            <FlipVIcon size={18} aria-hidden />
          </Tool>
        </div>
      </section>
      <section className={classes.section} aria-labelledby={`${ids}-scale`}>
        <h4 className={classes.sectionTitle} id={`${ids}-scale`}>
          Scale
        </h4>
        <div className={classes.row}>
          <NumberField
            label='W'
            name='W, output width in pixels'
            value={out.w}
            disabled={saving}
            onCommit={(value) =>
              change((current) => setScale(current, 'w', value))
            }
          />
          <span className={classes.times} aria-hidden>
            ×
          </span>
          <NumberField
            label='H'
            name='H, output height in pixels'
            value={out.h}
            disabled={saving}
            onCommit={(value) =>
              change((current) => setScale(current, 'h', value))
            }
          />
          <span
            className={classes.lockMark}
            title='Scaling keeps the proportions'
          >
            <LockIcon size={14} aria-hidden />
          </span>
        </div>
        <p className={classes.hint}>
          Down only, proportional. Largest is the crop:{' '}
          <span>
            {crop.w} × {crop.h}
          </span>
          .
        </p>
      </section>
      <section className={classes.section} aria-labelledby={`${ids}-apply`}>
        <h4 className={classes.sectionTitle} id={`${ids}-apply`}>
          Apply to
        </h4>
        <div
          className={classes.radios}
          role='radiogroup'
          aria-labelledby={`${ids}-apply`}
        >
          {APPLY_TO.map((option) => (
            <label key={option.value} className={classes.radio}>
              <input
                type='radio'
                name={`${ids}-apply-to`}
                value={option.value}
                checked={session.applyTo === option.value}
                disabled={saving}
                onChange={() =>
                  updateSession((value) => setApplyTo(value, option.value))
                }
              />
              <span className={classes.radioText}>
                <span>{option.label}</span>
                {session.applyTo === option.value && (
                  <span className={classes.radioHint}>{option.hint}</span>
                )}
              </span>
            </label>
          ))}
        </div>
      </section>
      <div className={classes.footer}>
        <Button
          variant='default'
          size='xs'
          leftSection={<UndoIcon size={14} aria-hidden />}
          disabled={!dirty || saving}
          onClick={() => {
            updateSession(resetAll)
            // The button disables itself; keep the keyboard in the editor.
            document
              .querySelector<HTMLElement>('[data-mm-crop]')
              ?.focus({ preventScroll: true })
          }}
        >
          Reset changes
        </Button>
        <span className={classes.hint}>{PROMISE}</span>
      </div>
    </>
  )
}

function Tool({
  label,
  name,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string
  name: string
  pressed?: boolean
  disabled: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type='button'
      className={classes.tool}
      aria-label={name}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
      <span aria-hidden>{label}</span>
    </button>
  )
}

/**
 * A pixel field: typing is free, the value applies on Enter or when the
 * field is left; the shown value follows the session otherwise.
 */
function NumberField({
  label,
  name,
  value,
  min = 1,
  disabled,
  reason = null,
  onCommit,
}: {
  label: string
  name: string
  value: number
  /** The smallest value applied; anything below is ignored. */
  min?: number
  disabled: boolean
  /** Why it is off, under the field (its description). */
  reason?: string | null
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  // Esc leaves the field (the keymap blurs it) without applying the draft.
  const discard = useRef(false)
  const commit = () => {
    if (discard.current) {
      discard.current = false
      setDraft(null)
      return
    }
    if (draft === null || draft === '') {
      setDraft(null)
      return
    }
    const parsed = Number(draft)
    setDraft(null)
    if (
      Number.isFinite(parsed) &&
      parsed >= min &&
      Math.round(parsed) !== value
    ) {
      onCommit(Math.round(parsed))
    }
  }
  return (
    <TextInput
      className={classes.number}
      size='xs'
      inputMode='numeric'
      aria-label={name}
      description={reason}
      leftSection={<span className={classes.numberLabel}>{label}</span>}
      value={draft ?? String(value)}
      disabled={disabled}
      onChange={(event) =>
        setDraft(event.currentTarget.value.replace(/[^0-9]/g, ''))
      }
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          commit()
        } else if (event.key === 'Escape') {
          discard.current = true
        }
      }}
    />
  )
}

// ---------------------------------------------------------------------------
// File maintenance (inspector.md §6 "File maintenance")
// ---------------------------------------------------------------------------

function editedOn(item: LibraryItemFull): string {
  if (!item.editedAt) {
    return 'Edited before.'
  }
  const date = new Date(item.editedAt).toLocaleDateString('en', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  return `Edited ${date}.`
}

function FileSection({
  item,
  dirty,
}: {
  item: LibraryItemFull
  dirty: boolean
}) {
  const queryClient = useQueryClient()
  const headingId = useId()
  const task = useTasks((state) => taskFor(state.tasks, [item.id]))
  const restore = useCan('edit-image', item)
  const replace = useCan('replace', item)
  const pdf = isPdf(item)
  const regenerateVerdict = useCan('regenerate', item)
  const regenerable = item.kind === 'image' || pdf
  const blockedHint = dirty ? 'Save or cancel your edits first.' : null
  return (
    <section className={classes.file} aria-labelledby={headingId}>
      <h4 className={classes.sectionTitle} id={headingId}>
        File
      </h4>
      {task ? (
        <TaskProgress task={task} />
      ) : (
        <>
          {item.restorable && (
            <Maintenance
              label='Restore original'
              icon={<UndoIcon size={16} aria-hidden />}
              disabled={dirty || !restore.ok}
              hint={
                restore.ok
                  ? `${editedOn(item)} Undoes every saved edit; the URL stays the same.`
                  : `${restore.reason}.`
              }
              onClick={() => void restoreOriginal(queryClient, item)}
            />
          )}
          {regenerable && (
            <Maintenance
              label={pdf ? 'Regenerate preview' : 'Regenerate thumbnails'}
              icon={<RegenerateIcon size={16} aria-hidden />}
              disabled={dirty || !regenerateVerdict.ok}
              hint={
                !regenerateVerdict.ok
                  ? `${regenerateVerdict.reason}.`
                  : pdf
                    ? 'Rebuilds the preview images WordPress makes from the first page.'
                    : `Rebuilds ${plural(Math.max(0, item.sizes.length - 1), 'size')} from the full image — after a theme adds sizes, or if thumbnails look wrong.`
              }
              onClick={() => void regenerate(queryClient, [item])}
            />
          )}
          <ReplaceZone
            item={item}
            disabled={dirty || !replace.ok}
            reason={replace.ok ? null : `${replace.reason}.`}
            onFile={(file) => void replaceFile(queryClient, item, file)}
          />
        </>
      )}
      {blockedHint && (
        <p className={`${classes.hint} ${classes.blocked}`}>
          <InfoIcon size={14} aria-hidden />
          {blockedHint}
        </p>
      )}
    </section>
  )
}

function Maintenance({
  label,
  icon,
  disabled,
  hint,
  onClick,
}: {
  label: string
  icon: ReactNode
  disabled: boolean
  hint: string
  onClick: () => void
}) {
  return (
    <div className={classes.maint}>
      <Button
        variant='default'
        size='xs'
        leftSection={icon}
        disabled={disabled}
        onClick={onClick}
      >
        {label}
      </Button>
      <p className={classes.hint}>{hint}</p>
    </div>
  )
}

function TaskProgress({ task }: { task: Task }) {
  const value =
    task.done !== null && task.total !== null && task.total > 0
      ? task.done / task.total
      : null
  const count =
    task.kind === 'replace'
      ? value === null
        ? null
        : `${Math.round(value * 100)} %`
      : task.done !== null && task.total !== null
        ? `${task.done.toLocaleString('en')} / ${task.total.toLocaleString('en')}`
        : null
  return (
    <div className={classes.task} data-testid='editor-task'>
      <div className={classes.taskRow}>
        <span>{task.label}</span>
        {count && <span className={classes.taskCount}>{count}</span>}
      </div>
      <Meter value={value} label={task.label.replace(/…$/, '')} />
    </div>
  )
}

function ReplaceZone({
  item,
  disabled,
  reason,
  onFile,
}: {
  item: LibraryItemFull
  disabled: boolean
  reason: string | null
  onFile: (file: File) => void
}) {
  const zoneRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const state = useRef({ disabled, onFile })
  state.current = { disabled, onFile }

  // Pragmatic's external adapter; B2's drop-anywhere overlay leaves
  // [data-mm-drop-zone] alone.
  useEffect(() => {
    const element = zoneRef.current
    if (!element) {
      return
    }
    return dropTargetForExternal({
      element,
      canDrop: ({ source }) =>
        !state.current.disabled && containsFiles({ source }),
      onDragEnter: () => setOver(true),
      onDragLeave: () => setOver(false),
      onDrop: ({ source }) => {
        setOver(false)
        const [file] = getFiles({ source })
        if (file) {
          state.current.onFile(file)
        }
      },
    })
  }, [])

  return (
    <div className={classes.maint}>
      <div
        ref={zoneRef}
        className={classes.zone}
        data-mm-drop-zone=''
        data-over={over || undefined}
        data-disabled={disabled || undefined}
        data-testid='replace-zone'
      >
        <ReplaceIcon size={20} aria-hidden />
        <div className={classes.zoneText}>
          <strong>Replace file</strong>
          <span>
            Drop a {subtypeOf(item.mime)} here, or{' '}
            <button
              type='button'
              className={classes.link}
              disabled={disabled}
              onClick={() => inputRef.current?.click()}
            >
              choose a file
            </button>
          </span>
        </div>
        <input
          ref={inputRef}
          type='file'
          accept={item.mime}
          hidden
          tabIndex={-1}
          aria-hidden
          data-testid='replace-input'
          onChange={(event) => {
            const [file] = event.currentTarget.files ?? []
            event.currentTarget.value = ''
            if (file) {
              state.current.onFile(file)
            }
          }}
        />
      </div>
      <p className={classes.hint}>
        {reason ??
          'Keeps the ID and URL, so every post using it shows the new file.'}
      </p>
    </div>
  )
}
