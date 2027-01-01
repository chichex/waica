import { mergePrefabComponentProps, resolveSceneSpace, sceneRenderIssues, sceneShadowIssues } from '@waica/engine'
import type {
  ParamSpec,
  PrefabJson,
  SceneComponentJson,
  SceneJson,
  SceneSpace,
} from '@waica/engine'
import { collisionCategoryFindings } from './collision-category-validation.js'
import { objectRecord } from './component-metadata.js'
import { checkComponentParams, overrideParamFindings } from './component-param-findings.js'
import {
  checkComponent,
  componentList,
  componentUpdateIssueKey,
  componentUpdateIssues,
  validateComponentUpdateSchedule,
  validateParamReferences,
} from './component-validation.js'
import { entityWiringFindings } from './behavior-wiring-validation.js'
import { checkHeightmaps } from './heightmap-validation.js'
import { sceneHingeFindings } from './hinge-validation.js'
import { checkOverriddenCopies } from './model-copies-validation.js'
import { namesModels } from './model-reference-validation.js'
import { checkChangedVersions } from './model-versions-validation.js'
import { inheritedPlatformPathFindings } from './moving-platform-param-validation.js'
import { physicsCompositionFindings } from './physics-param-validation.js'
import { validateSceneRagdolls } from './ragdoll-validation.js'
import { validateEntitySpace, validateSceneSimulation, validateSceneSpace } from './space-validation.js'
import { validateEntitySceneTransition } from './scene-transition-validation.js'
import { validateSceneNesting } from './scene-nesting-validation.js'
import { sceneTilemapTransformFindings } from './tilemap-transform-validation.js'
import { validateInstanceChildren } from './prefab-children-validation.js'
import { animatorCompositionFindings, animatorPropsChanged, changesAnimatorClips, validateAnimatorClips } from './animator-validation.js'
import { changesStateBehavior, validateStateMachines } from './state-machine-validation.js'
import { checkSurroundingImages, holdsTexture } from './texture-reference-validation.js'
import { add, type LooseSceneEntity, type ValidationContext } from './validation-context.js'

/** One scene file and the Project-wide facts its entities are checked against. */
export interface SceneScope {
  readonly file: string
  readonly prefabs: ReadonlyMap<string, PrefabJson>
  readonly uiNames: ReadonlySet<string>
  readonly knownScenes: ReadonlySet<string>
  readonly context: ValidationContext
}

/**
 * A scene entity's own components and overrides over its (possibly missing)
 * prefab. The merged prefab+override component list is resolved lazily: only
 * when a check actually needs it (an override that changes a ref param, a
 * clip-context change, an inline ref:clip lookup that needs the effective
 * sibling AnimatedSprite, state-machine revalidation, or the physics
 * composition of an entity that overrides or adds to its prefab). A plain
 * "prefab: ref" entity with no overrides and no inline components never pays
 * for building it: its effective components are its prefab's.
 */
interface EntityComposition {
  readonly ref: string
  readonly inline: SceneComponentJson[]
  readonly overrides: Record<string, unknown>
  readonly prefab: PrefabJson | undefined
  effective(): SceneComponentJson[]
  isResolved(): boolean
}

type ReferenceScopes = Map<SceneComponentJson, ReadonlySet<string> | undefined>

function resolvedEntityComponents(
  entity: LooseSceneEntity,
  prefab?: PrefabJson,
): SceneComponentJson[] {
  const overrides = objectRecord(entity.overrides)
  const inherited = componentList(prefab?.components).map((component) => ({
    type: component.type,
    props: mergePrefabComponentProps({ ...component, props: objectRecord(component.props) }, objectRecord(overrides[component.type])),
  }))
  return [...inherited, ...componentList(entity.components)]
}

export function validateScene(scene: SceneJson, scope: SceneScope): void {
  const rawEntities: unknown[] = Array.isArray(scene.entities) ? scene.entities : []
  const entities = rawEntities
    .map((entity, index) => ({ entity, index }))
    .filter(
      (entry): entry is { entity: LooseSceneEntity; index: number } =>
        !!entry.entity && typeof entry.entity === 'object' && !Array.isArray(entry.entity),
    )
  const entries = entities.map(({ entity }) => entity)
  const componentsOf = (entity: LooseSceneEntity): SceneComponentJson[] =>
    resolvedEntityComponents(entity, typeof entity.prefab === 'string' ? scope.prefabs.get(entity.prefab) : undefined)
  validateSceneCamera(scene, entries, scope)
  validateSceneNesting(entries, { file: scope.file, space: resolveSceneSpace(scene.render), context: scope.context, componentsOf })
  scope.context.findings.push(...sceneTilemapTransformFindings(entities, { file: scope.file, prefabs: scope.prefabs, componentsOf }))
  // Render policies are validated even when their effects are switched off.
  for (const issue of [...sceneRenderIssues(scene.render), ...sceneShadowIssues(scene.render)]) {
    add(scope.context, 'error', 'invalid-scene-render', issue.message, scope.file, issue.field)
  }
  checkSurroundingImages(scene.render, scope.file, scope.context)
  // render.space, the camera against it and the 2D-only render options (issue #154 CA-13).
  validateSceneSpace(scene, scope)
  const space = resolveSceneSpace(scene.render)
  validateSceneSimulation(scene, space, scope)
  for (const ui of Array.isArray(scene.ui) ? scene.ui : []) {
    if (typeof ui === 'string' && !scope.uiNames.has(ui)) {
      add(scope.context, 'warning', 'unknown-ui-piece', `Unknown UI piece "${ui}".`, scope.file, ui)
    }
  }
  for (const entry of entities) validateSceneEntity(entry, scope, space)
  if (space === '3d') {
    validateSceneRagdolls(entities, { ...scope, componentsOf }, scope.context)
    scope.context.findings.push(...sceneHingeFindings(entities, { ...scope, componentsOf }))
  }
}

function validateSceneCamera(
  scene: SceneJson,
  entities: readonly LooseSceneEntity[],
  scope: SceneScope,
): void {
  const entityNames = new Set(
    entities.map((entity) => (typeof entity.name === 'string' ? entity.name : '')).filter(Boolean),
  )
  const follow = scene.camera?.follow
  if (typeof follow === 'string' && follow && !entityNames.has(follow)) {
    add(
      scope.context,
      'warning',
      'camera-follow-unknown-entity',
      `Camera follows unknown entity "${follow}".`,
      scope.file,
      follow,
    )
  }
}

function validateSceneEntity(
  { entity, index }: { entity: LooseSceneEntity; index: number },
  scope: SceneScope,
  space: SceneSpace,
): void {
  const { context, file } = scope
  const entityRef =
    typeof entity.name === 'string' && entity.name ? entity.name : `entity[${index}]`
  const inline = componentList(entity.components)
  const site = { file, ref: entityRef, space }
  validateLocalParams({ inline, overrides: entity.overrides }, site, context)
  context.findings.push(
    ...validateEntitySceneTransition(entity, entityRef, file, scope.prefabs, scope.knownScenes),
  )
  const prefab = validatePrefabReference(entity, entityRef, scope)
  if (prefab) validateInheritedParams({ entity, prefab }, site, scope)
  validateEntitySpace({ entity, ref: entityRef, prefab }, space, scope)
  const composition = entityComposition(entity, entityRef, prefab)
  checkHeightmaps(effectiveComponents(composition), { file, ref: entityRef, space, transform: entity }, context)
  // In a 2D scene the physics components are already space mismatches; a second finding would ask for a Collider that could not run there either.
  if (space === '3d') validateEntity3dComposition(composition, scope)
  validateEntityParamReferences(composition, scope)
  context.findings.push(...entityWiringFindings(composition, { file, ref: entityRef, space }, context))

  // Re-evaluate inherited state behavior only when this entity actually
  // changes a StateMachine, an AnimatedSprite or the clips its 3D siblings
  // provide. Unrelated overrides keep the prefab-level finding as the single
  // source of truth.
  if (changesStateBehavior(inline, composition.overrides)) {
    validateStateMachines(composition.effective(), file, entityRef, context)
  }

  // A plain prefab instance inherits the prefab-level result already emitted
  // above. Inline components create a new effective composition; report only
  // the issues they introduce, not every inherited issue again.
  if (inline.length > 0) {
    const inheritedIssues = new Set(
      componentUpdateIssues(componentList(prefab?.components), context).map(
        componentUpdateIssueKey,
      ),
    )
    validateComponentUpdateSchedule(composition.effective(), file, entityRef, context, inheritedIssues)
  }
}

interface SceneEntitySite {
  file: string
  ref: string
  space: SceneSpace
}

function validateLocalParams({ inline, overrides }: { inline: SceneComponentJson[]; overrides: unknown }, site: SceneEntitySite, context: ValidationContext): void {
  for (const component of inline) {
    checkComponent(component, site.file, site.ref, context)
    checkComponentParams(component, site, context)
  }
  context.findings.push(...overrideParamFindings(overrides, site))
}

function validateInheritedParams({ entity, prefab }: { entity: LooseSceneEntity; prefab: PrefabJson }, site: SceneEntitySite, scope: SceneScope): void {
  const { context, knownScenes } = scope
  const { file, ref, space } = site
  const platform = componentList(prefab.components).find(({ type }) => type === 'MovingPlatform')
  context.findings.push(...inheritedPlatformPathFindings(platform?.props, objectRecord(entity.overrides).MovingPlatform, site))
  if (typeof entity.prefab === 'string') {
    validateInstanceChildren({ entity, entityRef: ref, prefab, prefabRef: entity.prefab, file }, { space, knownScenes, context })
  }
}

/** What a 3D scene asks of an entity's composition: its physics bodies, its Animator's Model and, when it changes them, its Model's copies and lighter versions and its Animator's clips. */
function validateEntity3dComposition(composition: EntityComposition, { file, context }: SceneScope): void {
  const { ref, inline, overrides } = composition
  context.findings.push(...physicsCompositionFindings(effectiveComponents(composition), file, ref))
  context.findings.push(...animatorCompositionFindings(effectiveComponents(composition), file, ref))
  checkOverriddenCopies(composition, { file, ref }, context)
  checkChangedVersions(composition, { file, ref }, context)
  // The prefab already checked its Animator's clips; only an entity that changes them is checked again.
  if (changesAnimatorClips(inline, overrides)) {
    validateAnimatorClips(composition.effective(), { file, ref, context, changed: animatorPropsChanged(inline, overrides) })
  }
}

/** The components the entity ends up with: its prefab's as they are, unless it overrides or adds to them. */
function effectiveComponents(composition: EntityComposition): SceneComponentJson[] {
  const plain = composition.inline.length === 0 && Object.keys(composition.overrides).length === 0
  return plain ? componentList(composition.prefab?.components) : composition.effective()
}

function entityComposition(
  entity: LooseSceneEntity,
  ref: string,
  prefab: PrefabJson | undefined,
): EntityComposition {
  let resolved: SceneComponentJson[] | undefined
  return {
    ref,
    inline: componentList(entity.components),
    overrides: objectRecord(entity.overrides),
    prefab,
    effective: () => (resolved ??= resolvedEntityComponents(entity, prefab)),
    isResolved: () => resolved !== undefined,
  }
}

/** The entity's prefab, after reporting a missing prefab or overrides for components it lacks. */
function validatePrefabReference(
  entity: LooseSceneEntity,
  entityRef: string,
  scope: SceneScope,
): PrefabJson | undefined {
  const prefabRef = typeof entity.prefab === 'string' ? entity.prefab : undefined
  if (!prefabRef) return undefined
  const prefab = scope.prefabs.get(prefabRef)
  if (!prefab) {
    add(
      scope.context,
      'error',
      'broken-prefab-ref',
      `Entity "${entityRef}" references missing prefab "${prefabRef}".`,
      scope.file,
      prefabRef,
    )
    return undefined
  }
  const componentTypes = new Set(componentList(prefab.components).map((component) => component.type))
  for (const override of Object.keys(objectRecord(entity.overrides))) {
    if (!componentTypes.has(override)) {
      add(
        scope.context,
        'warning',
        'override-key-not-in-prefab',
        `Override "${override}" is not a component in prefab "${prefabRef}".`,
        scope.file,
        prefabRef,
      )
    }
  }
  return prefab
}

function declaresRefKind(
  context: ValidationContext,
  type: string,
  kind: NonNullable<ParamSpec['ref']>,
): boolean {
  return Object.values(context.componentMetadata.get(type)?.params ?? {}).some(
    (spec) => spec.ref === kind && spec.options === undefined,
  )
}

function validateEntityParamReferences(composition: EntityComposition, scope: SceneScope): void {
  const { context } = scope
  // Undefined scope means "check every declared ref param" — correct for
  // inline components (never validated elsewhere) and for a component a
  // clip-context change forces a full recheck of. A Set scopes the check
  // to only the override's changed params, so a prefab-level finding for
  // a param the override never touched is not reported a second time
  // under the scene file.
  const referenceScopes: ReferenceScopes = new Map()
  for (const component of composition.inline) referenceScopes.set(component, undefined)
  scopeOverriddenReferences(composition, scope, referenceScopes)
  const changesClipContext =
    composition.inline.some((component) => component.type === 'AnimatedSprite') ||
    Object.hasOwn(composition.overrides, 'AnimatedSprite')
  if (changesClipContext) {
    for (const component of composition.effective()) {
      // A clip-context change can affect params this component didn't
      // itself change, so this always widens to a full check rather than
      // narrowing an already-scoped entry from the override loop.
      if (declaresRefKind(context, component.type, 'clip')) referenceScopes.set(component, undefined)
    }
  }
  const needsSiblings =
    composition.isResolved() ||
    [...referenceScopes.keys()].some((component) => declaresRefKind(context, component.type, 'clip'))
  validateParamReferences(
    [...referenceScopes.entries()].map(([component, only]) => ({ component, only })),
    needsSiblings ? composition.effective() : [...referenceScopes.keys()],
    scope.file,
    context,
  )
}

/** Checks overridden Hitbox categories and scopes each override to the ref params it changes. */
function scopeOverriddenReferences(
  composition: EntityComposition,
  scope: SceneScope,
  referenceScopes: ReferenceScopes,
): void {
  const inlineTypes = new Set(composition.inline.map((component) => component.type))
  for (const [type, rawPatch] of Object.entries(composition.overrides)) {
    const patch = objectRecord(rawPatch)
    if (type === 'Hitbox') {
      scope.context.findings.push(...collisionCategoryFindings(patch, scope.file, composition.ref))
    }
    if (inlineTypes.has(type)) continue
    const params = scope.context.componentMetadata.get(type)?.params ?? {}
    const changedRefParams = new Set(
      Object.keys(patch).filter((param) => {
        const spec = Object.hasOwn(params, param) ? params[param] : undefined
        if ((spec && namesModels(spec)) || holdsTexture(type, param, spec)) return true
        return spec?.ref !== undefined && spec.options === undefined
      }),
    )
    if (changedRefParams.size === 0) continue
    const effective = composition.effective().find((component) => component.type === type)
    if (effective && !referenceScopes.has(effective)) referenceScopes.set(effective, changedRefParams)
  }
}
