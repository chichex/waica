import { directionGaps, isPlayableClip, resolveDirectionalClip, type SceneComponentJson, type StateJson } from '@waica/engine'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { animatorPlayable } from './animator-validation.js'
import { siblingClipLoops } from './component-validation.js'
import { reportDirectionGaps } from './direction-gap-validation.js'
import { objectRecord } from './component-metadata.js'
import { isBoundAction } from './param-reference-resolution.js'
import { directFiles } from './project-path.js'
import { add, type ValidationContext } from './validation-context.js'

/** Where the machines being checked live, and the clips their sibling Clip Target declares. */
interface MachineScope {
  readonly file: string
  readonly ref: string | undefined
  readonly context: ValidationContext
  /** Whether each declared clip loops (an AnimatedSprite ClipDef's `loop`, default true); undefined with no sibling target. */
  readonly clipLoops: ReadonlyMap<string, boolean> | undefined
  /** The declared clip names: `clipLoops`' keys, undefined with no sibling target. */
  readonly clips: ReadonlySet<string> | undefined
  /** The Animator's blends among `clips` (issue #205); undefined for a sprite or unknown clips. */
  readonly blends?: ReadonlySet<string>
}

/** One state of a machine, with the machine's whole state table for cross-state checks. */
interface MachineState {
  readonly name: string
  readonly definition: StateJson
  readonly states: Record<string, StateJson>
  /** The state's `clip` override, undefined when it plays the clip of its name. */
  readonly explicitClip: string | undefined
  /** The clip the runtime looks up: the override, else the state's name. */
  readonly clip: string
}

function machineStates(component: SceneComponentJson): Record<string, StateJson> {
  return objectRecord(component.props?.states) as Record<string, StateJson>
}

function escapedRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export async function projectRoleStateSources(projectPath: string): Promise<Map<string, string[]>> {
  const sources = new Map<string, string[]>()
  for (const file of await directFiles(path.join(projectPath, 'src/roles'), '.ts')) {
    const source = await readFile(path.join(projectPath, 'src/roles', file), 'utf8')
    for (const match of source.matchAll(/\bdefine(?:Role|States)\s*\(\s*(['"])([^'"]+)\1/g)) {
      const role = match[2]
      if (!role) continue
      sources.set(role, [...(sources.get(role) ?? []), source.slice(match.index)])
    }
  }
  return sources
}

function roleSourceHasState(source: string, state: string): boolean {
  const statesMarkers = [...source.matchAll(/\bstates\s*:/g)]
  const candidate = statesMarkers.at(-1)
  const registration = candidate ? source.slice(candidate.index) : source
  return new RegExp(`\\b${escapedRegex(state)}\\s*:`).test(registration)
}

/**
 * The states a role definition accounts for: the ones it has code for, or, for
 * a role registered without any (npc), its starter graph's, which need none
 * (issue #338). A state an author adds to such a role still has no code.
 */
function accountedStates(definition: unknown): object | undefined {
  const { states, graph } = objectRecord(definition)
  const accounted = states ?? objectRecord(graph).states
  return accounted && typeof accounted === 'object' ? accounted : undefined
}

/**
 * The states of every role definition `@waica/behaviors` exports
 * (`CHARACTER_ROLE`, `PLAYER_ROLE`, …), by export name: what a project role
 * file registers when it passes one by reference, `defineRole('character',
 * CHARACTER_ROLE)`, and spells no state of its own (review of PR #169).
 */
export function behaviorRoleStates(behaviors: Record<string, unknown>): ReadonlyMap<string, ReadonlySet<string>> {
  const roles = new Map<string, ReadonlySet<string>>()
  for (const [name, value] of Object.entries(behaviors)) {
    const states = accountedStates(value)
    if (states) roles.set(name, new Set(Object.keys(states)))
  }
  return roles
}

/** The states of the `@waica/behaviors` role definition the role's registration passes by reference, if it does. */
function referencedBehaviorStates(source: string, role: string, behaviorRoles: ValidationContext['behaviorRoles']): ReadonlySet<string> | undefined {
  const reference = new RegExp(`\\bdefine(?:Role|States)\\s*\\(\\s*(['"])${escapedRegex(role)}\\1\\s*,\\s*([A-Za-z_$][\\w$]*)`).exec(source)
  const identifier = reference?.[2]
  return identifier === undefined ? undefined : behaviorRoles.get(identifier)
}

/** Mirrors flat state files and recognizes project role registrations: textually, or by a `@waica/behaviors` role passed by reference. */
function stateCodeExists(
  role: string,
  state: string,
  context: ValidationContext,
): boolean {
  const logicStates = context.manifest.bundle.logicSets?.[role]
  const definition = context.manifest.bundle.roles[role]
  // A role with its own logic set has code, so its graph accounts for nothing.
  const roleStates = logicStates ? definition?.states : accountedStates(definition)
  return (
    (!!roleStates && Object.hasOwn(roleStates, state)) ||
    (!!logicStates && Object.hasOwn(logicStates, state)) ||
    context.stateFiles.has(state) ||
    (context.roleStateSources.get(role) ?? []).some(
      (source) => roleSourceHasState(source, state) || (referencedBehaviorStates(source, role, context.behaviorRoles)?.has(state) ?? false),
    )
  )
}

const STATE_BEHAVIOR_TYPES = new Set(['StateMachine', 'AnimatedSprite'])

/**
 * The override keys of a Clip Target's 3D siblings that change which clips a
 * machine's states resolve against (the glb and the animation files, which of
 * their clips loop, and the blends that join them); `Model.color` or `Animator.fade` keep the prefab's
 * state findings as they are (review of PR #168).
 */
const STATE_CLIP_KEYS: Readonly<Record<string, readonly string[]>> = { Model: ['src'], Animator: ['clips', 'blends', 'animationFiles'] }

/**
 * Whether an entity's inline components or overrides change the state
 * behavior its prefab already had checked: a scene entity's, or an
 * instance's child overrides of a prefab's child (ADR 0061).
 */
export function changesStateBehavior(inline: readonly SceneComponentJson[], overrides: Record<string, unknown>): boolean {
  return (
    inline.some((component) => STATE_BEHAVIOR_TYPES.has(component.type) || Object.hasOwn(STATE_CLIP_KEYS, component.type)) ||
    Object.entries(overrides).some(
      ([type, patch]) => STATE_BEHAVIOR_TYPES.has(type) || (STATE_CLIP_KEYS[type] ?? []).some((key) => Object.hasOwn(objectRecord(patch), key)),
    )
  )
}

export function validateStateMachines(
  components: SceneComponentJson[],
  file: string,
  ref: string | undefined,
  context: ValidationContext,
): void {
  // The clips of the entity's Clip Target: its AnimatedSprite's, or its Animator's from the glb its Model names and its animation files (issue #166 CA-9, issue #441).
  const sprite = siblingClipLoops(components)
  const animator = sprite ? undefined : animatorPlayable(components, context)
  const clipLoops = sprite ?? animator?.loops
  const scope: MachineScope = { file, ref, context, clipLoops, clips: clipLoops && new Set(clipLoops.keys()), blends: animator?.blends }
  for (const machine of components.filter((component) => component.type === 'StateMachine')) {
    validateMachine(machine, scope)
  }
}

function validateMachine(machine: SceneComponentJson, scope: MachineScope): void {
  const states = machineStates(machine)
  const realNames = Object.keys(states).filter((name) => name !== '*')
  const role = typeof machine.props?.role === 'string' ? machine.props.role : ''
  const initial = initialState(machine, realNames)
  for (const name of realNames) {
    const state = machineState(name, states)
    validateStateClip(state, scope)
    validateClipEndEdge(state, scope)
    validateStateTransitions(state, scope)
    if (name !== initial && !isTransitionTarget(states, name)) {
      add(
        scope.context,
        'warning',
        'unreachable-state',
        `Nothing transitions to state "${name}" and it is not initial.`,
        scope.file,
        scope.ref ?? name,
      )
    }
    if (!stateCodeExists(role, name, scope.context)) {
      add(
        scope.context,
        'info',
        'no-state-code',
        `State "${name}" has no built-in code, project role registration or src/states/${name}.ts.`,
        scope.file,
        scope.ref ?? name,
      )
    }
  }
}

/** One state with the clip it looks up at runtime: its `clip` override, else its name. */
function machineState(name: string, states: Record<string, StateJson>): MachineState {
  const definition = objectRecord(states[name])
  const explicitClip = typeof definition.clip === 'string' ? definition.clip : undefined
  return { name, definition, states, explicitClip, clip: explicitClip ?? name }
}

/** The machine's declared initial state, else its first real state. */
function initialState(machine: SceneComponentJson, realNames: readonly string[]): string {
  const declared = machine.props?.initial
  return typeof declared === 'string' && declared ? declared : (realNames[0] ?? '')
}

function validateStateClip({ name, explicitClip, clip }: MachineState, scope: MachineScope): void {
  if (!scope.clips) return
  const animation = scope.context.manifest.animation
  const ref = explicitClip === undefined ? (scope.ref ?? name) : `StateMachine.states.${name}.clip`
  // A clip drawn for some facings is checked facing by facing (issue #202);
  // one drawn for none is present, or not, as a whole.
  const gaps = animation ? directionGaps(animation, scope.clips, clip) : []
  if (gaps.length > 0) {
    reportDirectionGaps(gaps, { state: name, explicit: explicitClip !== undefined, file: scope.file, ref, context: scope.context })
    return
  }
  // No "empty means none" special case here: the runtime looks up
  // `this.states[state]?.clip ?? state`, and '' survives that nullish
  // coalesce, so an explicit empty clip is looked up literally and must
  // be validated like any other explicit value (unlike Collectible.stat,
  // which the runtime genuinely treats as unset).
  if (!isPlayableClip(scope.clips, clip, animation)) {
    add(
      scope.context,
      explicitClip === undefined ? 'warning' : 'error',
      'missing-clip',
      `State "${name}" uses missing animation clip "${clip}".`,
      scope.file,
      ref,
    )
  }
}

/**
 * A `clip:end` edge fires only when the state's clip is a one-shot (issue
 * #166 CA-2): on a looping clip it never fires, silently. A clip the target
 * does not declare is `missing-clip`'s business and reports nothing here.
 */
function validateClipEndEdge({ name, definition, clip }: MachineState, scope: MachineScope): void {
  const transitions = Array.isArray(definition.transitions) ? definition.transitions : []
  if (!transitions.some((transition) => objectRecord(transition).on === 'clip:end')) return
  const looping = loopingClipFor(clip, scope)
  if (looping === undefined) return
  // A blend has no `loop` to turn off (issue #205): the state has to leave on something else.
  const why = scope.blends?.has(looping)
    ? 'is a blend, which never ends; leave this state on another trigger'
    : 'loops and never ends; set loop: false on the clip'
  add(
    scope.context,
    'warning',
    'clip-end-on-looping-clip',
    `State "${name}" leaves on clip:end, but its clip "${looping}" ${why}.`,
    scope.file,
    scope.ref ?? name,
  )
}

/**
 * The first clip the state can end up playing that loops, or undefined when
 * none does. The literal name covers the name-based path; under a
 * directional contract the runtime resolves `<state>-<dir>` per facing —
 * mirrors and the contract's state fallbacks included, the same walk
 * `isPlayableClip` takes — so each facing's resolved clip is checked too.
 */
function loopingClipFor(clip: string, scope: MachineScope): string | undefined {
  const { clipLoops } = scope
  if (!clipLoops) return undefined
  const animation = scope.context.manifest.animation
  const resolved = animation
    ? animation.directions.map((direction) => resolveDirectionalClip(animation, clipLoops.keys(), clip, direction).clip)
    : []
  return [clip, ...resolved].find((candidate) => candidate !== undefined && clipLoops.get(candidate) === true)
}

function validateStateTransitions(state: MachineState, scope: MachineScope): void {
  const transitions = Array.isArray(state.definition.transitions) ? state.definition.transitions : []
  for (const transition of transitions) {
    if (!transition || typeof transition !== 'object') continue
    validateTransitionTarget((transition as { to?: unknown }).to, state, scope)
    validateTransitionInput((transition as { on?: unknown }).on, scope)
  }
}

function validateTransitionTarget(to: unknown, { name, states }: MachineState, scope: MachineScope): void {
  if (typeof to === 'string' && to !== '*' && !Object.hasOwn(states, to)) {
    add(
      scope.context,
      'warning',
      'dangling-transition-target',
      `State "${name}" transitions to missing state "${to}".`,
      scope.file,
      scope.ref ?? name,
    )
  }
}

function validateTransitionInput(on: unknown, scope: MachineScope): void {
  if (typeof on !== 'string' || !on.startsWith('input:')) return
  const action = on.slice('input:'.length)
  if (!isBoundAction(scope.context.bindings, action)) {
    add(
      scope.context,
      'warning',
      'input-action-unbound',
      `Input action "${action}" has no bindings.`,
      scope.file,
      action,
    )
  }
}

function isTransitionTarget(states: Record<string, StateJson>, name: string): boolean {
  return Object.values(states).some((candidate) =>
    (Array.isArray(candidate?.transitions) ? candidate.transitions : []).some(
      (transition) => transition?.to === name,
    ),
  )
}
