// The core store (Zustand): the UI state every feature shares. Feature-local
// state (drafts, tree expansion, upload queue, …) lives in feature stores.
//
// - selection + anchor + focus (rules in selection.ts)
// - overlay: the transient layer over the centre (peek, editor, …)
// - zoom: detail mode's zoom level
// - panels: folder column and inspector (persisted in localStorage)
// - viewport: the breakpoint the shell measured
// - connectivity: online/offline as the data layer sees WordPress
// - bootstrap: the server's `bootstrap` answer once boot has it
//
// URL state (folder, filters, item, …) is not here: it lives in the URL
// (core/url), which is the source of truth for anything shareable.

import {
  createJSONStorage,
  persist,
  type StateStorage,
} from 'zustand/middleware'
import { createStore, type StoreApi } from 'zustand/vanilla'
import type { Bootstrap } from '../../../../../shared/library-api'
import * as selection from './selection'

export type Viewport = 'wide' | 'medium' | 'narrow' | 'phone'

/** Breakpoints (interaction-spec §6): the lower bound of each viewport. */
export const VIEWPORT_MIN_WIDTH = {
  wide: 1200,
  medium: 900,
  narrow: 600,
} as const

export function viewportForWidth(width: number): Viewport {
  if (width >= VIEWPORT_MIN_WIDTH.wide) {
    return 'wide'
  }
  if (width >= VIEWPORT_MIN_WIDTH.medium) {
    return 'medium'
  }
  if (width >= VIEWPORT_MIN_WIDTH.narrow) {
    return 'narrow'
  }
  return 'phone'
}

export const INSPECTOR_TABS = ['info', 'edit', 'usage'] as const
export type InspectorTab = (typeof INSPECTOR_TABS)[number]

/**
 * Overlays over the centre region. Features add their own with module
 * augmentation:
 *
 *     declare module '../../core/state/store' {
 *       interface OverlayRegistry { 'move-to': true }
 *     }
 */
export interface OverlayRegistry {
  peek: true
  editor: true
}
export type OverlayName = keyof OverlayRegistry

/** Detail zoom's keyboard steps: Fit, then 50 %, 100 %, 200 % (interaction-spec §5). */
export const ZOOM_STEPS = ['fit', 0.5, 1, 2] as const
/** Fit, or a scale × the picture's own pixels (a pinch settles anywhere). */
export type ZoomLevel = 'fit' | number

/**
 * Z, a double-click or a double tap on the picture: Fit goes to 100 %,
 * any other zoom back to Fit.
 */
export function toggledZoom(zoom: ZoomLevel): ZoomLevel {
  return zoom === 'fit' ? 1 : 'fit'
}

/** The next keyboard step from any zoom, also one a pinch left between steps. */
export function nextZoomStep(zoom: ZoomLevel, direction: 1 | -1): ZoomLevel {
  const scales = ZOOM_STEPS.slice(1) as number[]
  if (zoom === 'fit') {
    return direction === 1 ? (scales[0] as number) : 'fit'
  }
  if (direction === 1) {
    return scales.find((step) => step > zoom + 1e-9) ?? zoom
  }
  return [...scales].reverse().find((step) => step < zoom - 1e-9) ?? 'fit'
}

export const FOLDER_WIDTH = { min: 220, max: 480, default: 280 } as const

export interface PanelsState {
  foldersOpen: boolean
  folderWidth: number
  /** The inspector's state at ≥ 1200 px (remembered). */
  inspectorOpen: boolean
  inspectorTab: InspectorTab
}

/**
 * Asked before the inspector leaves the Edit tab (another tab, or
 * collapsing it): true lets it go now. False keeps it; the guard may run
 * `proceed` later (e.g. after "Discard your edits?"), which leaves without
 * asking again. The image editor (B1) sets it while it has a session.
 */
export type InspectorLeaveGuard = (proceed: () => void) => boolean

export interface Connectivity {
  state: 'online' | 'offline'
  /** When it went offline (ms since epoch); null while online. */
  since: number | null
  /** The error code or reason that made it offline. */
  reason: string | null
}

export interface CoreState extends selection.SelectionState {
  /**
   * The item the second Esc unfocused (D71): the next arrow resumes from
   * it. Null once anything is focused again, or after a folder change.
   */
  focusBeforeEscape: number | null
  overlay: OverlayName | null
  zoom: ZoomLevel
  panels: PanelsState
  /**
   * The inspector below 1200 px. It starts collapsed there and isn't
   * remembered, so a narrow window never overrides the wide preference.
   */
  compactInspectorOpen: boolean
  /**
   * The folder drawer below 900 px: starts closed and isn't remembered,
   * like compactInspectorOpen.
   */
  compactFoldersOpen: boolean
  viewport: Viewport
  connectivity: Connectivity
  bootstrap: Bootstrap | null
  editLeaveGuard: InspectorLeaveGuard | null
}

export interface CoreActions {
  selectOnly(id: number): void
  /** A plain click or tap (D75): the focus moves, the selection doesn't. */
  focusItem(id: number): void
  toggleSelected(id: number): void
  /**
   * Shift+click: `origin` is where the focus was before the press (pressing
   * a tile focuses it before the click arrives).
   */
  selectRange(
    id: number,
    order: readonly number[],
    additive?: boolean,
    origin?: number | null,
  ): void
  selectAll(order: readonly number[]): void
  clearSelection(): void
  /** Esc in the grid (D68): the selection first, then the focus. */
  escapeSelection(): void
  /** Clears the selection and the focus (a click on empty grid space). */
  clearAll(): void
  setSelection(ids: Iterable<number>): void
  moveFocus(
    id: number,
    mode: 'select' | 'focus-only' | 'extend',
    order?: readonly number[],
  ): void
  setFocus(id: number | null): void
  /** Detail mode shows `id`: the focus moves to it, never the selection (D68). */
  followDetailItem(id: number): void
  resetSelection(): void
  pruneSelection(removed: Iterable<number>): void

  openOverlay(name: OverlayName): void
  closeOverlay(name?: OverlayName): void

  setZoom(zoom: ZoomLevel): void
  stepZoom(direction: 1 | -1): void

  setPanels(patch: Partial<PanelsState>): void
  /** Opens or closes the folder column (or drawer) for the current viewport. */
  setFoldersOpen(open: boolean): void
  toggleFolders(): void
  setFolderWidth(width: number): void
  /** Opens or closes the inspector for the current viewport. */
  setInspectorOpen(open: boolean): void
  toggleInspector(): void
  /** Rail click: open that tab, or collapse when it is the open tab. */
  selectInspectorTab(tab: InspectorTab): void
  /** Consulted before leaving the Edit tab; null removes it. */
  setEditLeaveGuard(guard: InspectorLeaveGuard | null): void
  setViewport(viewport: Viewport): void

  setConnectivity(state: 'online' | 'offline', reason?: string | null): void
  setBootstrap(bootstrap: Bootstrap | null): void
}

export type CoreStore = CoreState & CoreActions

export const DEFAULT_PANELS: PanelsState = Object.freeze({
  foldersOpen: true,
  folderWidth: FOLDER_WIDTH.default,
  inspectorOpen: true,
  inspectorTab: 'info',
})

export function clampFolderWidth(width: number): number {
  if (!Number.isFinite(width)) {
    return FOLDER_WIDTH.default
  }
  return Math.round(
    Math.min(FOLDER_WIDTH.max, Math.max(FOLDER_WIDTH.min, width)),
  )
}

/** Below 900 px the folder column is a drawer. */
export function isCompactViewport(viewport: Viewport): boolean {
  return viewport === 'narrow' || viewport === 'phone'
}

/** The folder column's effective open state at a viewport. */
export function isFoldersOpen(state: CoreState): boolean {
  return isCompactViewport(state.viewport)
    ? state.compactFoldersOpen
    : state.panels.foldersOpen
}

/** The inspector's effective open state at a viewport. */
export function isInspectorOpen(state: CoreState): boolean {
  return state.viewport === 'wide'
    ? state.panels.inspectorOpen
    : state.compactInspectorOpen
}

export const PANELS_STORAGE_KEY = 'wpu-media-manager:panels'

export interface CoreStoreOptions {
  /** Where panels persist; defaults to localStorage. Tests pass a fake or null. */
  storage?: StateStorage | null
}

function pickSelection(state: CoreState): selection.SelectionState {
  return {
    selection: state.selection,
    anchor: state.anchor,
    focus: state.focus,
  }
}

function sanitisePanels(value: unknown): PanelsState {
  const raw = (
    typeof value === 'object' && value !== null ? value : {}
  ) as Record<string, unknown>
  const tab = raw.inspectorTab
  return {
    foldersOpen:
      typeof raw.foldersOpen === 'boolean'
        ? raw.foldersOpen
        : DEFAULT_PANELS.foldersOpen,
    folderWidth: clampFolderWidth(
      typeof raw.folderWidth === 'number'
        ? raw.folderWidth
        : DEFAULT_PANELS.folderWidth,
    ),
    inspectorOpen:
      typeof raw.inspectorOpen === 'boolean'
        ? raw.inspectorOpen
        : DEFAULT_PANELS.inspectorOpen,
    inspectorTab: (INSPECTOR_TABS as readonly unknown[]).includes(tab)
      ? (tab as InspectorTab)
      : DEFAULT_PANELS.inspectorTab,
  }
}

export function createCoreStore(
  options: CoreStoreOptions = {},
): StoreApi<CoreStore> {
  const storage =
    options.storage === undefined
      ? createJSONStorage<{ panels: PanelsState }>(() => window.localStorage)
      : options.storage === null
        ? undefined
        : createJSONStorage<{ panels: PanelsState }>(
            () => options.storage as StateStorage,
          )

  return createStore<CoreStore>()(
    persist(
      (set, get) => {
        const setSelectionState = (next: selection.SelectionState) => {
          const current = pickSelection(get())
          if (
            next.selection !== current.selection ||
            next.anchor !== current.anchor ||
            next.focus !== current.focus
          ) {
            set(
              next.focus === null ? next : { ...next, focusBeforeEscape: null },
            )
          }
        }
        const setFolders = (open: boolean) => {
          const state = get()
          if (isCompactViewport(state.viewport)) {
            set({ compactFoldersOpen: open })
          } else {
            set({ panels: { ...state.panels, foldersOpen: open } })
          }
        }
        const setInspector = (open: boolean) => {
          const state = get()
          if (state.viewport === 'wide') {
            set({ panels: { ...state.panels, inspectorOpen: open } })
          } else {
            set({ compactInspectorOpen: open })
          }
        }
        // `leave` runs unless it leaves the open Edit tab and the guard
        // keeps it (the guard may run it later itself).
        const leavingEdit = (leave: () => void, staysOnEdit: boolean) => {
          const state = get()
          const guard = state.editLeaveGuard
          const onEdit =
            isInspectorOpen(state) && state.panels.inspectorTab === 'edit'
          if (guard && onEdit && !staysOnEdit && !guard(leave)) {
            return
          }
          leave()
        }
        const selectTab = (tab: InspectorTab) => {
          const state = get()
          if (isInspectorOpen(state) && state.panels.inspectorTab === tab) {
            setInspector(false)
            return
          }
          set({ panels: { ...get().panels, inspectorTab: tab } })
          setInspector(true)
        }
        return {
          ...selection.EMPTY_SELECTION,
          focusBeforeEscape: null,
          overlay: null,
          zoom: 'fit',
          panels: DEFAULT_PANELS,
          compactInspectorOpen: false,
          compactFoldersOpen: false,
          viewport: 'wide',
          connectivity: { state: 'online', since: null, reason: null },
          bootstrap: null,
          editLeaveGuard: null,

          selectOnly: (id) =>
            setSelectionState(selection.selectOnly(pickSelection(get()), id)),
          focusItem: (id) =>
            setSelectionState(selection.focusOnly(pickSelection(get()), id)),
          toggleSelected: (id) =>
            setSelectionState(selection.toggle(pickSelection(get()), id)),
          selectRange: (id, order, additive = false, origin) => {
            const state = pickSelection(get())
            setSelectionState(
              selection.rangeTo(
                state,
                order,
                id,
                additive,
                origin === undefined ? state.focus : origin,
              ),
            )
          },
          selectAll: (order) =>
            setSelectionState(selection.selectAll(pickSelection(get()), order)),
          clearSelection: () =>
            setSelectionState(selection.clearSelection(pickSelection(get()))),
          escapeSelection: () => {
            const { focus, selection: selected } = get()
            setSelectionState(selection.escapeStep(pickSelection(get())))
            if (selected.size === 0 && focus !== null) {
              set({ focusBeforeEscape: focus })
            }
          },
          clearAll: () =>
            setSelectionState(selection.clearAll(pickSelection(get()))),
          setSelection: (ids) => {
            const next = new Set(ids)
            set({ selection: next, anchor: get().anchor })
          },
          moveFocus: (id, mode, order) =>
            setSelectionState(
              selection.moveFocus(pickSelection(get()), id, mode, order),
            ),
          setFocus: (id) => {
            if (get().focus !== id) {
              set(
                id === null
                  ? { focus: id }
                  : { focus: id, focusBeforeEscape: null },
              )
            }
          },
          followDetailItem: (id) =>
            setSelectionState(
              selection.followDetailItem(pickSelection(get()), id),
            ),
          resetSelection: () => {
            setSelectionState(selection.resetForFolderChange())
            set({ focusBeforeEscape: null })
          },
          pruneSelection: (removed) =>
            setSelectionState(
              selection.pruneSelection(pickSelection(get()), new Set(removed)),
            ),

          openOverlay: (name) => set({ overlay: name }),
          closeOverlay: (name) => {
            if (name === undefined || get().overlay === name) {
              set({ overlay: null })
            }
          },

          setZoom: (zoom) => set({ zoom }),
          stepZoom: (direction) =>
            set({ zoom: nextZoomStep(get().zoom, direction) }),

          setPanels: (patch) =>
            set({ panels: sanitisePanels({ ...get().panels, ...patch }) }),
          setFoldersOpen: setFolders,
          toggleFolders: () => setFolders(!isFoldersOpen(get())),
          setFolderWidth: (width) => {
            const { panels } = get()
            set({ panels: { ...panels, folderWidth: clampFolderWidth(width) } })
          },
          setInspectorOpen: (open) =>
            leavingEdit(() => setInspector(open), open),
          toggleInspector: () => {
            const open = !isInspectorOpen(get())
            leavingEdit(() => setInspector(open), open)
          },
          // On the open Edit tab, any tab leaves it (Edit itself collapses).
          selectInspectorTab: (tab) => leavingEdit(() => selectTab(tab), false),
          setEditLeaveGuard: (guard) => set({ editLeaveGuard: guard }),
          setViewport: (viewport) => {
            const state = get()
            if (state.viewport === viewport) {
              return
            }
            // Wide and compact keep separate open flags; a session in the
            // Edit tab mustn't be dropped by a rotation or a resize.
            const keepEdit =
              state.editLeaveGuard !== null &&
              isInspectorOpen(state) &&
              state.panels.inspectorTab === 'edit'
            set({ viewport })
            if (keepEdit && !isInspectorOpen(get())) {
              setInspector(true)
            }
          },

          setConnectivity: (state, reason = null) => {
            const current = get().connectivity
            if (
              current.state === state &&
              (state === 'online' || current.reason === reason)
            ) {
              return
            }
            set({
              connectivity:
                state === 'online'
                  ? { state, since: null, reason: null }
                  : { state, since: current.since ?? Date.now(), reason },
            })
          },
          setBootstrap: (bootstrap) => set({ bootstrap }),
        }
      },
      {
        name: PANELS_STORAGE_KEY,
        version: 1,
        storage,
        partialize: (state) => ({ panels: state.panels }),
        merge: (persisted, current) => ({
          ...current,
          panels: sanitisePanels(
            (persisted as { panels?: unknown } | undefined)?.panels,
          ),
        }),
      },
    ),
  )
}
