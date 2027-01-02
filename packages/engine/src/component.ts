import type { Entity } from './entity.js'
import type { Game } from './game.js'
import type { Solid } from './components/solid.js'
import type { SaveValue } from './saves/save-file.js'

/** Metadata for a parameter editable from the inspector. */
export interface ParamSpec {
  label?: string
  min?: number
  max?: number
  step?: number
  /** Specialized editor control for values that are otherwise plain JSON; `vector2-list` is a list of `[x, y]` points, `models` a list of what a `model` holds, each alone or as a `{ file, boneMap, as }` (see Animator.animationFiles), `list` one of objects that `item` describes (see Collider.shapes). */
  kind?: 'string-list' | 'vector2' | 'vector2-list' | 'vector3' | 'color' | 'texture' | 'model' | 'models' | 'list' | 'optional-text'
  /** What each object of a `list` holds. */
  item?: ListItemSpec
  /** Allowed values for a string param; rendered as a dropdown. Takes precedence over ref. */
  options?: string[]
  /** Project value this string param names; rendered and validated as a typed reference. */
  ref?: 'prefab' | 'stat' | 'action' | 'clip' | 'sound' | 'ui'
}

/** What the objects of a `kind: 'list'` param hold. */
export interface ListItemSpec {
  /** A param for each field. */
  params: Record<string, ParamSpec>
  /** A new item, whose fields also stand for the ones an item leaves out. */
  value: Readonly<Record<string, unknown>>
}

/**
 * The scene space a component belongs to (ADR 0027): `'2d'` components draw,
 * collide or light the orthographic world, move or query over its x/y plane,
 * or need a sibling that does; `'3d'` ones need a perspective camera;
 * `'both'` run anywhere. A component that declares nothing is `'both'`.
 */
export type ComponentSpace = '2d' | '3d' | 'both'

/** The values of `ComponentSpace`, for the checks that read a marker from data (the project component protocol, conformance). */
export const COMPONENT_SPACES: readonly ComponentSpace[] = ['2d', '3d', 'both']

export interface ComponentClass<T extends Component = Component> {
  new (): T
  /**
   * Stable component name (survives minification).
   * Used for `waica.params.json` overrides and the inspector.
   */
  componentName: string
  /** Friendly name the inspector shows instead of componentName. */
  displayName?: string
  /** Which properties the inspector exposes, with their ranges. */
  params?: Record<string, ParamSpec>
  /** Sibling component updates that must complete before this one when present. */
  updateAfter?: readonly string[]
  /** The scene space this component belongs to; absent means both. */
  space?: ComponentSpace
  /**
   * Instance fields holding runtime state rather than authorable defaults.
   * Excluded from authoringDefaults(); a subclass that does not redeclare
   * this inherits its base's list.
   */
  transient?: readonly string[]
}

/** Cardinal unit normal pointing away from the contacted Solid surface. */
export interface ContactNormal {
  readonly x: -1 | 0 | 1
  readonly y: -1 | 0 | 1
}

/** A physical DynamicBody contact, deliberately separate from Hitbox triggers. */
export interface SolidContact {
  /** Entity that owns the contacted Solid. */
  readonly entity: Entity
  readonly solid: Solid
  readonly axis: 'x' | 'y'
  readonly normal: ContactNormal
}

/** A 3D contact between two entities' solid Colliders, read after the physics step. */
export interface BodyContact {
  /** The entity whose component receives the hook. */
  readonly entity: Entity
  /** The entity it is in contact with. */
  readonly other: Entity
  /** Unit normal in world space, pointing from `entity` to `other`. */
  readonly normal: { readonly x: number; readonly y: number; readonly z: number }
  /** A world-space point on the contact. */
  readonly point: { readonly x: number; readonly y: number; readonly z: number }
}

/**
 * A pluggable piece of an entity. User behaviors and engine ones are the
 * same thing: Component subclasses with public props.
 */
export abstract class Component {
  static componentName = 'Component'
  static displayName?: string
  static params?: Record<string, ParamSpec>
  static updateAfter?: readonly string[]
  static space?: ComponentSpace
  static transient?: readonly string[]

  entity!: Entity
  game!: Game

  /** Replaces automatic runtime-state discovery for Runtime Snapshots. */
  inspectState?(): unknown
  /**
   * What this component keeps in a Save (ADR 0037): any JSON value, or
   * undefined to keep nothing this time. Called by `game.saves.capture()`.
   */
  saveState?(): SaveValue | undefined
  /** Puts back what `saveState()` returned, once a load has rebuilt the scene and every entity is ready. */
  restoreState?(state: SaveValue): void

  /** Runs once the component is mounted on its entity. */
  onReady?(): void
  /**
   * Runs once per Simulation Step, so several times in a late frame and not at
   * all in a frame with no step due: the place for everything that changes the
   * simulation.
   */
  onUpdate?(dt: number): void
  /**
   * Runs once per drawn frame, after its steps and before the draw, also with
   * zero steps and while the game is paused: the place for work that only feeds
   * the picture (rain, wind, smoke). It reads the simulation, `game.time.now`
   * included, and never changes it, or the result would depend on the frame
   * rate (ADR 0014): move render objects of your own, not `entity.position`.
   */
  onFrame?(): void
  /** Runs after the scene changes between identity and projected rendering. */
  onProjectionChange?(projection: 'isometric' | null): void
  /**
   * Runs on overlap when the mask of this entity's Hitbox (2D) or Collider (3D)
   * names the other's layer. In 3D one of the two is a sensor, or both are
   * solids that go through each other (`Collider.passesThrough`), and a solid
   * is told only by a mask it declares.
   */
  onCollide?(other: Entity): void
  /**
   * Runs before a finite hit lands on this entity's Health
   * (`@waica/behaviors`): returns what is left of `amount`, and 0 blocks the
   * hit. The entity's components run in order, each given what the one
   * before it left. `source` is whatever dealt the hit, a projectile rather
   * than its shooter.
   */
  modifyDamage?(amount: number, source?: Entity): number
  /** Runs once per Simulation Step for each entity this entity's solid Collider is in contact with (3D, issue #159). */
  onBodyContact?(contact: BodyContact): void
  /** Runs when this entity's DynamicBody physically contacts a Solid. */
  onContact?(contact: SolidContact): void
  /**
   * Runs when this entity wins the nearest-Interactable scan and the
   * initiator interacts with it (a keypress or a click-to-move NPC order).
   */
  onInteract?(initiator: Entity): void
  /** Runs when the entity is destroyed or the component removed. */
  onDestroy?(): void
}
