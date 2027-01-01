import type { Game, PickedTarget, RaycastPick } from '@waica/engine'
import { useLayoutEffect, useRef, useState, type PointerEvent, type RefObject, type WheelEvent } from 'react'
import { selectableEntity } from './prefab-groups'
import { screenRect, type ScreenRect } from './viewport-entity-gesture'
import type { EditView3d } from './viewport-3d-view'
import { isThreeDView } from './viewport-camera'
import { zoomEditView } from './viewport-game'
import { beginGesture, commitMarquee3d, dragGesture, endGesture, type Gesture, type GestureCallbacks, type GestureHost, type Marquee3d, type PointerStep } from './viewport-gestures'
import type { EditCamera, ViewportLive } from './viewport-live'
import { hoverCursor, toWorld } from './viewport-pointer-targets'

export interface ViewportPointerSession {
  canvasRef: RefObject<HTMLCanvasElement | null>
  gameRef: RefObject<Game | null>
  liveRef: RefObject<ViewportLive>
  camRef: RefObject<EditCamera>
  camLiveRef: RefObject<{ x: number; y: number } | null>
  /** The 3D edit view of an edit-mode Game; a 3D scene picks through it. */
  view3dRef: RefObject<EditView3d | null>
  showCamera: boolean
}

/** What a pick selects: a prefab's child selects its instance, since the scene file holds the instance (ADR 0061). */
function selectablePick(pick: RaycastPick<PickedTarget> | null): PickedTarget | null {
  const hit = pick?.entity ?? null
  return hit === null || hit === 'camera' ? hit : selectableEntity(hit)
}

/**
 * A click's pick in a 3D scene (issue #173 CA-13, CA-14): an entity selects
 * it (Shift toggles it in the multi-selection), the camera icon opens the
 * camera inspector, and empty space clears the selection (Shift keeps it).
 */
function select3d(pick: RaycastPick<PickedTarget> | null, shiftKey: boolean, callbacks: GestureCallbacks): void {
  const picked = selectablePick(pick)
  if (picked === 'camera') callbacks.onSelectCamera?.()
  else if (picked && shiftKey) callbacks.onToggleSelect?.(picked.name)
  else if (picked) callbacks.onSelect(picked.name)
  else if (!shiftKey) callbacks.onSelect(null)
}

/** A plain left press of a mouse, which picks or paints; any other navigates the Editor Camera (a finger orbits, so a touch does neither). */
const isPlainPress = (e: PointerEvent<HTMLElement>): boolean => e.button === 0 && !e.altKey && e.pointerType !== 'touch'

/** The stroke that a plain press starts in an edited 3D scene while the copies brush is armed (issue #489); null for any other press. */
function paint3d(view3d: EditView3d | null, e: PointerEvent<HTMLElement>): Gesture | null {
  const stroke = view3d?.isActive() && !view3d.editingComponent() && isPlainPress(e) ? view3d.copies.begin(e.clientX, e.clientY) : null
  return stroke && { kind: 'copies', stroke }
}

/** A plain 3D press picks immediately on a target, or waits to distinguish a click from a marquee on empty space. */
function press3d({ session, host, running }: PointerContext, e: PointerEvent<HTMLElement>): boolean {
  const view = session.view3dRef.current
  if (!view?.isActive()) return false
  // A press on a gizmo handle drags it (CA-18): it picks nothing.
  if (!isPlainPress(e) || view.grabbing()) return true
  const pick = view.pick(e.clientX, e.clientY)
  if (pick?.entity || !host.callbacks.onRangeSelect) select3d(pick, e.shiftKey, host.callbacks)
  else {
    const { pointerId, clientX, clientY, shiftKey } = e
    running.current = { kind: 'marquee3d', pointerId, start: { clientX, clientY, shiftKey }, dragged: false }
    // The native camera and gizmo listeners also capture on the canvas. Do not steal their capture.
    capturePointer(e, session.canvasRef.current ?? e.currentTarget)
  }
  return true
}

const MARQUEE_DRAG_PX = 4

function followMarquee3d(gesture: Marquee3d, e: PointerEvent<HTMLElement>, host: GestureHost): void {
  if (gesture.pointerId !== e.pointerId) return
  const rect = screenRect(gesture.start, e)
  gesture.dragged ||= Math.max(rect.width, rect.height) >= MARQUEE_DRAG_PX
  if (gesture.dragged) host.showMarquee(rect)
}

function releaseMarquee3d({ session, host, running }: PointerContext, e: PointerEvent<HTMLElement>, gesture: Marquee3d): void {
  if (gesture.pointerId !== e.pointerId) return
  running.current = null
  host.showMarquee(null)
  const view = session.view3dRef.current
  if (!view?.isActive()) return
  const rect = screenRect(gesture.start, e)
  const { shiftKey } = gesture.start
  if (gesture.dragged || Math.max(rect.width, rect.height) >= MARQUEE_DRAG_PX) {
    commitMarquee3d(session.liveRef.current, host.callbacks, { hits: view.marquee(rect), toggle: shiftKey })
  } else select3d(null, shiftKey, host.callbacks)
}

/** The pointer moves over an edited 3D scene: the circle of the copies brush goes with it, and so does the stroke that runs. True when it was one. */
function move3d(view3d: EditView3d | null, e: PointerEvent<HTMLElement>, gesture: Gesture | null): boolean {
  if (!view3d?.isActive()) return false
  if (view3d.editingComponent()) {
    if (!e.altKey && e.pointerType !== 'touch') view3d.hoverComponent(e)
    return true
  }
  const surface = view3d.copies.hover(e.clientX, e.clientY)
  if (gesture?.kind === 'copies') gesture.stroke.follow(surface)
  return true
}

/** Keeps the drag that starts with `e` coming to the surface, wherever the pointer goes. */
function capturePointer(e: PointerEvent<HTMLElement>, target = e.currentTarget): void {
  try {
    target.setPointerCapture(e.pointerId)
  } catch {
    // synthetic events or already-released pointers: the drag works anyway
  }
}

type GestureRef = RefObject<Gesture | null>

/** Reserve an actual component handle before the canvas's native camera listeners see the press. */
function captureComponentPress(view: EditView3d | null, e: PointerEvent<HTMLElement>, running: GestureRef): void {
  if (running.current || !isPlainPress(e)) return
  const drag = view?.beginComponentDrag(e)
  if (!drag) return
  running.current = { kind: 'component', drag, pointerId: e.pointerId }
  capturePointer(e)
}

/** Only the initiating pointer can cancel a captured component drag or 3D marquee. */
function cancelCapturedPointer({ session, host, running }: PointerContext, e: PointerEvent<HTMLElement>): void {
  const gesture = running.current
  if (gesture?.kind !== 'component' && gesture?.kind !== 'marquee3d') return
  if (gesture.pointerId !== e.pointerId) return
  running.current = null
  if (gesture.kind === 'component') gesture.drag.finish(session.liveRef.current, false)
  else host.showMarquee(null)
}

/** Shows `cursor` on the live Game's canvas inside the viewport surface, where the cursor always was. */
function showHoverCursor(surface: HTMLElement, cursor: string): void {
  const target = surface.querySelector('canvas') ?? surface
  target.style.cursor = cursor
}

interface PointerContext {
  session: ViewportPointerSession
  host: GestureHost
  running: GestureRef
}

/** The pointer over the live 2D world, or null outside edit mode. */
function editStep({ session, host }: PointerContext, e: PointerEvent<HTMLElement>): PointerStep | null {
  const game = session.gameRef.current
  const live = session.liveRef.current
  if (!game || live.mode !== 'edit' || isThreeDView(game)) return null
  const point = toWorld(session.canvasRef.current, game, e)
  return { world: { game, live }, host, at: { point, shiftKey: e.shiftKey, clientX: e.clientX, clientY: e.clientY } }
}

function pressViewport(context: PointerContext, e: PointerEvent<HTMLElement>): void {
  const { session, running } = context
  if (running.current?.kind === 'component' || running.current?.kind === 'marquee3d') return
  const view = session.view3dRef.current
  const stroke = paint3d(view, e)
  if (stroke) running.current = stroke
  const step = stroke || press3d(context, e) ? null : editStep(context, e)
  if (!step) return
  capturePointer(e)
  running.current = beginGesture(step)
}

function moveViewport(context: PointerContext, e: PointerEvent<HTMLElement>): void {
  const { session, host, running } = context
  const gesture = running.current
  if (gesture?.kind === 'marquee3d') return followMarquee3d(gesture, e, host)
  if (gesture?.kind === 'component') {
    if (gesture.pointerId === e.pointerId) gesture.drag.follow(session.liveRef.current, e)
    return
  }
  const step = move3d(session.view3dRef.current, e, gesture) ? null : editStep(context, e)
  if (!step) return
  if (gesture && gesture.kind !== 'copies') running.current = dragGesture(step, gesture)
  else showHoverCursor(e.currentTarget, hoverCursor(step.world.game, step.world.live, step.at.point))
}

function releaseViewport(context: PointerContext, e: PointerEvent<HTMLElement>): void {
  const { session, host, running } = context
  const { gameRef, liveRef, camLiveRef } = session
  const gesture = running.current
  if (gesture?.kind === 'marquee3d') return releaseMarquee3d(context, e, gesture)
  if (gesture?.kind === 'component') {
    if (gesture.pointerId !== e.pointerId) return
    // The release writes the last preview shown, not its own position: what was seen is what is saved.
    gesture.drag.finish(liveRef.current, true)
  } else if (gesture) endGesture({ game: gameRef.current, live: liveRef.current }, host, gesture)
  running.current = null
  camLiveRef.current = null
}

interface MarqueeScope {
  mode: ViewportLive['mode']
  threeD: boolean
  scenePath?: string
  epoch: number
}

/** One pointer gesture at a time on the edit viewport, and its marquee and hover feedback. */
export function useViewportPointer(session: ViewportPointerSession, callbacks: GestureCallbacks, { mode, threeD, scenePath, epoch }: MarqueeScope) {
  const { canvasRef, camLiveRef, view3dRef, showCamera } = session
  const running = useRef<Gesture | null>(null)
  const [marqueeRect, setMarqueeRect] = useState<ScreenRect | null>(null)
  // End an in-flight marquee when the canvas or edited scene it belongs to goes away.
  useLayoutEffect(() => () => {
    if (running.current?.kind !== 'marquee3d') return
    running.current = null
    setMarqueeRect(null)
  }, [mode, threeD, scenePath, epoch])
  const host = { callbacks, showCamera, canvas: canvasRef, cameraDrag: camLiveRef, showMarquee: setMarqueeRect }
  const context = { session, host, running }
  return {
    marqueeRect,
    handlers: {
      onPointerDownCapture: (e: PointerEvent<HTMLElement>) => captureComponentPress(view3dRef.current, e, running),
      onPointerDown: (e: PointerEvent<HTMLElement>) => pressViewport(context, e),
      onPointerMove: (e: PointerEvent<HTMLElement>) => moveViewport(context, e),
      onPointerUp: (e: PointerEvent<HTMLElement>) => releaseViewport(context, e),
      onPointerCancel: (e: PointerEvent<HTMLElement>) => {
        // A cut-short copies stroke commits what it painted; component previews roll back.
        if (running.current?.kind === 'copies') releaseViewport(context, e)
        else cancelCapturedPointer(context, e)
      },
      onLostPointerCapture: (e: PointerEvent<HTMLElement>) => cancelCapturedPointer(context, e),
      onPointerLeave: () => view3dRef.current?.copies.leave(),
      onWheel: (e: WheelEvent<HTMLElement>) => zoomEditView(session, e.deltaY > 0 ? 1.1 : 1 / 1.1),
    },
  }
}
