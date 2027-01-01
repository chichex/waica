import { Collider, PointLight, SpotLight, THREE, type Game } from '@waica/engine'
import { findEntity, resolveComponents } from '../scene/ops'
import type { ComponentEditMode, ComponentEditPatch } from './component-edit-mode'
import { rounded } from './group-transform'
import type { EditorWorld, ViewportLive } from './viewport-live'

export type HandlePointer = Pick<PointerEvent, 'clientX' | 'clientY' | 'ctrlKey'>

export interface HandleMotion {
  watches: readonly string[]
  follow(pointer: HandlePointer, step: number | undefined): ComponentEditPatch | null
  end?(): void
}

/** Snap in the component's authored units, then round like entity transforms. */
export function draggedMeasure(value: number, step: number | undefined): number {
  return rounded(step ? Math.round(value / step) * step : value)
}

const COMPONENTS = { Collider, PointLight, SpotLight }
export type EditableComponent = Collider | PointLight | SpotLight

export interface ComponentTarget {
  component: EditableComponent
  mode: ComponentEditMode
}

function selectedMode(live: ViewportLive): ComponentEditMode | null {
  const mode = live.componentEdit
  if (!mode || mode.scenePath !== live.scenePath || mode.entity !== live.selected || (live.multiSelected?.length ?? 0) > 1) return null
  return mode
}

/** The viewport verifies the mode against its own live scene and selection. */
export function componentTarget(game: Game, live: ViewportLive): ComponentTarget | null {
  if (live.mode !== 'edit' || game.space !== '3d' || live.prefabStage) return null
  const mode = selectedMode(live)
  if (!mode) return null
  const entity = game.find(mode.entity)
  const component = entity?.get<EditableComponent>(COMPONENTS[mode.type])
  return entity?.alive && component ? { component, mode } : null
}

export function componentOffset(component: EditableComponent): THREE.Vector3 {
  return component instanceof Collider
    ? new THREE.Vector3(...component.offset)
    : new THREE.Vector3(component.offsetX, component.offsetY, component.offsetZ)
}

function savedProps(live: ViewportLive, { mode }: ComponentTarget): Record<string, unknown> | undefined {
  const entity = findEntity(live.scene, mode.entity)
  return entity && resolveComponents(entity, live.registry.prefabs).find(({ type }) => type === mode.type)?.props
}

const sameValue = (a: unknown, b: unknown): boolean => Object.is(a, b) || (
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((part: unknown, index) => Object.is(part, b[index]))
)
const finitePatch = (patch: ComponentEditPatch): boolean => Object.values(patch).every((value) =>
  typeof value === 'number' ? Number.isFinite(value) : value.every(Number.isFinite),
)

/** A preview owns only the values it wrote, never another edit or a replacement component. */
function componentPreview(game: Game, target: ComponentTarget, keys: readonly string[]) {
  const { component } = target
  const start = new Map(keys.map((key): [string, unknown] => [key, Reflect.get(component, key)]))
  let shown: ComponentEditPatch = {}
  const originalExists = (): boolean => {
    const { entity } = component
    return entity.alive && game.find(target.mode.entity) === entity && entity.components.includes(component)
  }
  return {
    intact: (): boolean => originalExists() && keys.every((key) => sameValue(Reflect.get(component, key), shown[key] ?? start.get(key))),
    show(patch: ComponentEditPatch): void {
      for (const key of Object.keys(shown)) {
        if (!Object.hasOwn(patch, key)) Reflect.set(component, key, start.get(key))
      }
      for (const [key, value] of Object.entries(patch)) Reflect.set(component, key, value)
      shown = patch
    },
    restore(keep: (key: string) => boolean): void {
      if (!originalExists()) return
      for (const [key, value] of Object.entries(shown)) {
        if (!keep(key) && sameValue(Reflect.get(component, key), value)) Reflect.set(component, key, start.get(key))
      }
    },
    changes: (): ComponentEditPatch => Object.fromEntries(Object.entries(shown).filter(([key, value]) => !sameValue(start.get(key), value))),
  }
}

export type ComponentDrag = ReturnType<typeof createComponentDrag>

/** One component gesture: local live preview, with a single write on a valid release. */
export function createComponentDrag({ game, live: initial }: EditorWorld, target: ComponentTarget, motion: HandleMotion) {
  const before = savedProps(initial, target)
  const preview = componentPreview(game, target, motion.watches)
  let ended = false
  const saved = (live: ViewportLive) => live.scene === initial.scene && live.registry.prefabs === initial.registry.prefabs ? before : savedProps(live, target)
  const valid = (live: ViewportLive): boolean => {
    if (ended || live.helpers3d === false || componentTarget(game, live)?.mode !== target.mode || !preview.intact()) return false
    const current = saved(live)
    return motion.watches.every((key) => sameValue(before?.[key], current?.[key]))
  }
  const finish = (live: ViewportLive, commit: boolean): void => {
    if (ended) return
    const write = commit && valid(live) ? live.onComponentEdited : undefined
    ended = true
    motion.end?.()
    if (write) {
      const changes = preview.changes()
      if (Object.keys(changes).length > 0) write(target.mode, changes)
    } else {
      const current = live.scenePath === initial.scenePath ? saved(live) : before
      preview.restore((key) => !sameValue(before?.[key], current?.[key]))
    }
  }
  return {
    active: (): boolean => !ended,
    validate(live: ViewportLive): void {
      if (!valid(live)) finish(live, false)
    },
    follow(live: ViewportLive, pointer: HandlePointer): void {
      if (!valid(live)) return finish(live, false)
      const patch = motion.follow(pointer, pointer.ctrlKey ? live.gizmo?.snap.position : undefined)
      if (patch && finitePatch(patch)) preview.show(patch)
    },
    finish,
  }
}
