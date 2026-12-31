// Painting and erasing the copies of the selected Model in an edited 3D scene
// (issue #489): what the brush is armed on, where the pointer meets the scene,
// the stroke of a drag, seen on the live Model as it goes and committed once
// when it ends, and the circle under the pointer. Which copies come and go is
// model-copies-brush.ts's.
import { Model, raycastPick, readModelCopies, THREE, type Entity, type Game } from '@waica/engine'
import type { RefObject } from 'react'
import type { EditorCamera } from './editor-camera'
import { copiesText, eraseCopies, paintCopies, standingCopies, type CopiesBrush, type StandingCopy } from './model-copies-brush'
import { selectedNames } from './viewport-3d-overlays'
import { unitCircle } from './viewport-light-gizmos'
import type { ViewportLive } from './viewport-live'
import { addOverlay, SELECTION_AMBER } from './viewport-selection-gizmos'

/** The brush and the live Model it paints. */
interface ArmedBrush {
  readonly brush: CopiesBrush
  readonly entity: Entity
  readonly model: Model
}

/** The brush, while it is on and its entity is all there is selected; null otherwise. */
function armedBrush(game: Game, live: ViewportLive): ArmedBrush | null {
  const brush = live.copiesBrush
  const selected = selectedNames(live)
  if (!brush || brush.mode === 'off' || selected.length !== 1 || selected[0] !== brush.entity) return null
  const entity = game.find(brush.entity)
  const model = entity?.get(Model)
  return entity && model ? { brush, entity, model } : null
}

/** The scene as the Editor Camera shows it. */
interface CameraView {
  readonly game: Game
  readonly editor: EditorCamera
}

/**
 * The surface at a point of the view, by the same ray as a click: a Model's or
 * the ground's, never the one of the Model being painted nor an icon of the
 * editor (as a dropped prefab, `use-prefab-drop.ts`). Null out of the view, or
 * where there is none.
 */
function surfaceIn({ game, editor }: CameraView, at: { nx: number; ny: number } | null, painted: Entity): THREE.Vector3 | null {
  if (!at || Math.min(at.nx, at.ny) < 0 || Math.max(at.nx, at.ny) > 1) return null
  const pick = raycastPick(editor.camera, at, game.entities.filter((entity) => entity !== painted))
  return pick && new THREE.Vector3().copy(pick.point)
}

/** The surface that the camera sees where `spot` is drawn: what a copy tried there rests on. */
function surfaceToward(view: CameraView, spot: THREE.Vector3, painted: Entity): THREE.Vector3 | null {
  const { camera } = view.editor
  camera.updateMatrixWorld()
  const { x, y, z } = spot.clone().project(camera)
  // What is behind the camera would be drawn mirrored in front of it, but for its depth.
  return Math.abs(z) > 1 ? null : surfaceIn(view, { nx: (x + 1) / 2, ny: (1 - y) / 2 }, painted)
}

/** One drag of the brush: every move shows on the live Model, which is not rebuilt (ADR 0078), and `finish` says what to save. */
export class CopiesStroke {
  private readonly frame: THREE.Matrix4
  private copies: readonly StandingCopy[]
  /** Where the pointer last met a surface; null while it is on none. */
  private last: THREE.Vector3 | null = null
  private changed = false

  constructor(
    private readonly armed: ArmedBrush,
    private readonly view: CameraView,
  ) {
    const { entity, model } = armed
    entity.node.updateWorldMatrix(true, false)
    this.frame = entity.node.matrixWorld.clone()
    this.copies = standingCopies(readModelCopies(model.copies).places, this.frame)
  }

  /** The pointer went to `surface`, or to where there is none. The brush goes there from where it was, or starts anew when no surface joins the two. */
  follow(surface: THREE.Vector3 | null): void {
    const from = this.last
    this.last = surface
    if (!surface || !this.armed.entity.alive) return
    const next = this.brushed(new THREE.Line3(from && this.joined(from, surface) ? from : surface, surface))
    if (next.length === this.copies.length) return
    this.copies = next
    this.changed = true
    // The empty text is the one model back, where an empty list would draw nothing.
    this.armed.model.copies = next.length === 0 ? '' : next.map(({ copy }) => copy)
  }

  /** What the scene is to hold; null when nothing changed, or when the stage was rebuilt meanwhile, which drops the stroke. */
  finish(): { name: string; copies: string } | null {
    const { entity } = this.armed
    return this.changed && entity.alive ? { name: entity.name, copies: copiesText(this.copies) } : null
  }

  /**
   * Whether a surface goes from one point to the other, however fast the drag:
   * what the camera sees halfway is within the brush of the straight line. Past
   * the edge of a Model it is not, and the line goes through what the Model hides.
   */
  private joined(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const { brush, entity } = this.armed
    const halfway = from.clone().lerp(to, 0.5)
    const seen = surfaceToward(this.view, halfway, entity)
    return seen !== null && seen.distanceTo(halfway) <= brush.radius
  }

  private brushed(path: THREE.Line3): StandingCopy[] {
    const { brush, entity } = this.armed
    if (brush.mode === 'erase') return eraseCopies(this.copies, { brush, path })
    const surfaceAt = (spot: THREE.Vector3): THREE.Vector3 | null => surfaceToward(this.view, spot, entity)
    return paintCopies(this.copies, { brush, path }, { frame: this.frame, surfaceAt, random: Math.random })
  }
}

/** The circle of the brush, lying flat, over whatever is drawn, so that no bump of the ground hides it. */
function addCircle(game: Game): THREE.Line {
  const circle = new THREE.Line(unitCircle(), new THREE.LineBasicMaterial({ color: SELECTION_AMBER, depthTest: false, transparent: true }))
  // The name by which the overlays are taken out with their Game (viewport-3d-overlays.ts).
  circle.name = 'waica:editor-copies-brush'
  circle.rotation.x = -Math.PI / 2
  circle.frustumCulled = false
  addOverlay(game, circle)
  return circle
}

/** The copies brush over an edited 3D scene; it does nothing while none is armed. */
export function createCopiesPainter(view: CameraView, live: RefObject<ViewportLive>) {
  const armed = (): ArmedBrush | null => armedBrush(view.game, live.current)
  let circle: THREE.Line | null = null
  /** The surface under the pointer, which the circle and the stroke share. */
  let under: THREE.Vector3 | null = null
  /** The pointer is at a client point: the surface under it, or null with no brush armed. */
  const hover = (clientX: number, clientY: number): THREE.Vector3 | null => {
    const target = armed()
    under = target && surfaceIn(view, view.editor.fractionAt(clientX, clientY), target.entity)
    return under
  }
  return {
    hover,
    /** The pointer went out of the view. */
    leave(): void {
      under = null
    },
    /** Starts a stroke where the pointer is pressed; null with no brush armed. */
    begin(clientX: number, clientY: number): CopiesStroke | null {
      const target = armed()
      if (!target) return null
      const stroke = new CopiesStroke(target, view)
      stroke.follow(hover(clientX, clientY))
      return stroke
    },
    /** Once per frame: the circle under the pointer, as wide as the brush. True while one is armed. */
    sync(active: boolean): boolean {
      const target = active ? armed() : null
      const shown = target && under
      if (shown) {
        circle ??= addCircle(view.game)
        circle.position.copy(shown)
        circle.scale.setScalar(target.brush.radius)
      }
      if (circle) circle.visible = shown !== null
      return target !== null
    },
  }
}
