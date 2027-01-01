// What the 3D edit view draws over the scene (issue #173), refreshed once per
// frame from the latest props: the XZ grid, the selection's outline or boxes,
// the icons a click selects through (CA-14) and the helpers
// (CA-17). All of it exists only while a 3D scene is edited; in Play the edit
// view, and so this, is never built.
import { Model, THREE, type Entity, type Game, type PickTarget } from '@waica/engine'
import { createGrid3d } from './viewport-3d-grid'
import { outlineSelection } from './viewport-3d-outline'
import { createHelpers3d, disposeObject } from './viewport-3d-helpers'
import { createIcons3d } from './viewport-3d-icons'
import { prefabGroup } from './prefab-groups'
import type { ViewportLive } from './viewport-live'
import type { EditableComponent } from './viewport-3d-component-drag'
import { addOverlay, SELECTION_AMBER } from './viewport-selection-gizmos'
import { createPlatformPaths } from './viewport-platform-paths'
import { createShadowHelpers } from './viewport-shadow-helpers'

/** Half the side of the cube that stands for an entity with no mesh. */
const MESHLESS_HALF = 0.5

/** An entity's world bounds: its meshes', or a unit cube around it when it has none (issue #173 inference 23). */
export function entityBounds3d(entity: Entity): THREE.Box3 {
  const box = new THREE.Box3().setFromObject(entity.node)
  if (!box.isEmpty()) return box
  const center = entity.node.getWorldPosition(new THREE.Vector3())
  return new THREE.Box3().setFromCenterAndSize(center, new THREE.Vector3().setScalar(MESHLESS_HALF * 2))
}

type Selection = Pick<ViewportLive, 'selected' | 'multiSelected'>

/** The names the selection holds: the multi-selection when it has several, else the single one. */
export function selectedNames(live: Selection): string[] {
  const multi = live.multiSelected ?? []
  if (multi.length > 1) return multi
  return live.selected ? [live.selected] : []
}

/** The world bounds of `entity` with the children its prefab spawned under it (ADR 0061): what its selection box and framing take in. */
export function groupBounds3d(entity: Entity): THREE.Box3 {
  return prefabGroup(entity).reduce((box, each) => box.union(entityBounds3d(each)), new THREE.Box3())
}

/** The union bounds of the selection's live entities, each with its prefab's children; null with nothing to frame. */
export function selectionBounds(game: Game, live: Selection): THREE.Box3 | null {
  const entities = selectedNames(live).map((name) => game.find(name)).filter((entity) => entity !== undefined)
  if (entities.length === 0) return null
  return entities.reduce((box, entity) => box.union(groupBounds3d(entity)), new THREE.Box3())
}

/** Pooled fallback boxes for the selected entities without an installed Model. */
function createSelectionBoxes(game: Game) {
  const boxes: THREE.Box3Helper[] = []
  return {
    sync(entities: readonly Entity[]): void {
      while (boxes.length < entities.length) {
        const box = new THREE.Box3Helper(new THREE.Box3(), SELECTION_AMBER)
        box.name = 'waica:editor-selection'
        addOverlay(game, box)
        boxes.push(box)
      }
      boxes.forEach((box, index) => {
        const entity = entities[index]
        box.visible = entity !== undefined
        if (entity) box.box.copy(groupBounds3d(entity))
      })
    },
  }
}

function createSelectionMarks(game: Game) {
  const boxes = createSelectionBoxes(game)
  const outline = outlineSelection(game)
  return {
    sync(selected: readonly string[]): void {
      let roots: Set<THREE.Object3D> | null = null
      const fallback: Entity[] = []
      for (const name of selected) {
        const entity = game.find(name)
        if (!entity) continue
        const root = entity.get(Model)?.loadedRoot
        if (root) (roots ??= new Set()).add(root)
        else fallback.push(entity)
      }
      boxes.sync(fallback)
      outline(roots)
    },
    dispose: () => outline(null),
  }
}

export type Overlays3d = ReturnType<typeof createOverlays3d>

export function createOverlays3d(game: Game) {
  const grid = createGrid3d(game)
  const selection = createSelectionMarks(game)
  const icons = createIcons3d(game)
  const helpers = createHelpers3d(game)
  const shadows = createShadowHelpers(game)
  const paths = createPlatformPaths(game)
  return {
    /** Draws everything while `active` (a 3D scene being edited), and hides it otherwise. */
    update(live: ViewportLive, active: boolean, component: EditableComponent | null = null): void {
      const editing = active && live.mode === 'edit'
      const selected = editing ? selectedNames(live) : []
      grid(live.grid, editing && live.grid.show)
      selection.sync(selected)
      icons.sync(live, active)
      helpers.sync(live, active && live.helpers3d !== false, component)
      paths(live.helpers3d === false ? [] : selected)
      if (editing) shadows.sync(selected, live.helpers3d !== false)
      else shadows.dispose()
    },
    /** Removes every overlay from the scene and frees its GPU resources. */
    dispose(): void {
      selection.dispose()
      shadows.dispose()
      const overlays: THREE.Object3D[] = []
      game.scene.traverse((object) => {
        if (object.name.startsWith('waica:editor-')) overlays.push(object)
      })
      for (const overlay of overlays) {
        overlay.removeFromParent()
        disposeObject(overlay)
      }
      icons.dispose()
    },
    /** The extra targets a click is tested against beside the Model roots. */
    targets: (): PickTarget[] => icons.targets(),
  }
}
