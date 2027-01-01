import { float, renderGroup, uniform } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { createRangedPointShadow } from './point-shadow.js'
import type { ResolvedLightShadow, ShadowFilter } from './scene-shadows.js'
import { createRangedSpotShadow } from './spot-shadow.js'

type Float = THREE.Node<'float'>
type FloatUniform = THREE.UniformNode<'float', number>
/** What makes the node of a shared map draw again only what moved. */
type Keep = (node: THREE.ShadowNode) => void

/** The three lights that take turns: every kind but the Sun's. */
export type SharingLight = THREE.PointLight | THREE.SpotLight

/** A light that has a shadow now. */
export interface SharedShadowOwner<Light extends SharingLight = SharingLight> {
  readonly light: Light
  readonly settings: ResolvedLightShadow
  /** How much of its shadow shows, from 0 to 1. */
  readonly weight: number
}

/** A light that is never in the scene, so it lights nothing: a map is drawn from it, wherever the map's owner stands. */
interface MapLight<Light extends SharingLight> {
  readonly light: Light
  readonly node: THREE.Node
  /** Stands where `owner` does, for a shadow that reaches `range`. */
  follow(owner: Light, range: number): void
  dispose(): void
}

function pointMapLight(filter: ShadowFilter, keep: Keep): MapLight<THREE.PointLight> {
  const light = new THREE.PointLight()
  const ranged = createRangedPointShadow(light, filter)
  keep(ranged.node)
  return {
    light,
    node: ranged.node,
    follow(owner, range) {
      owner.getWorldPosition(light.position)
      light.distance = owner.distance
      ranged.sync(range)
    },
    dispose: () => ranged.dispose(),
  }
}

function spotMapLight(filter: ShadowFilter, keep: Keep): MapLight<THREE.SpotLight> {
  const light = new THREE.SpotLight()
  const ranged = createRangedSpotShadow(light, filter)
  const node = new THREE.ShadowNode(light, light.shadow)
  keep(node)
  return {
    light,
    node,
    follow(owner, range) {
      owner.getWorldPosition(light.position)
      owner.target.getWorldPosition(light.target.position)
      light.updateMatrixWorld()
      light.target.updateMatrixWorld()
      light.angle = owner.angle
      ranged.sync(range)
    },
    dispose() {
      ranged.dispose()
      node.dispose()
    },
  }
}

/** One shadow map and the light whose turn it is. Without an owner it is neither drawn nor read. */
class SharedShadow<Light extends SharingLight> {
  owner: Light | null = null
  /** How much light it takes from a point, 0 to 1. A variable of the shader, so a pixel reads the map once for however many lights. */
  readonly darkness: Float
  private readonly open = uniform(0).setGroup(renderGroup)

  constructor(private readonly map: MapLight<Light>) {
    map.light.castShadow = true
    map.light.shadow.autoUpdate = false
    // @types/three leaves out what a shadow node gives: how lit a point is, from 0 to 1.
    const lit = map.node as THREE.Node<'float'>
    this.darkness = float(1).sub(this.open.greaterThan(0).select(lit, float(1))).toVar()
  }

  /** Draws the owner's shadow from the next render on; true when that changes the size of the map. */
  draw(owner: Light, settings: ResolvedLightShadow): boolean {
    const { shadow } = this.map.light
    const resized = shadow.mapSize.x !== settings.mapSize
    this.owner = owner
    this.open.value = 1
    shadow.autoUpdate = true
    shadow.mapSize.set(settings.mapSize, settings.mapSize)
    shadow.map?.setSize(settings.mapSize, settings.mapSize)
    shadow.bias = settings.bias
    shadow.normalBias = settings.normalBias
    shadow.radius = settings.radius
    this.map.follow(owner, settings.maxDistance)
    return resized
  }

  close(): void {
    this.owner = null
    this.open.value = 0
    this.map.light.shadow.autoUpdate = false
  }

  dispose(): void {
    this.map.dispose()
  }
}

/** What a light takes of one shadow: all of it or a part while it owns it, nothing otherwise. */
interface Share<Light extends SharingLight> {
  readonly shadow: SharedShadow<Light>
  readonly weight: FloatUniform
}

/** The shadows of one kind of light: a PointLight's map is a cube and a SpotLight's is not, so neither can use the other's. */
class SharedShadowSet<Light extends SharingLight> {
  private shadows: SharedShadow<Light>[] = []
  private readonly readers = new Map<Light, Share<Light>[]>()
  private resizes = 0

  constructor(private readonly limit: number, private readonly createMapLight: () => MapLight<Light>) {}

  attach(light: Light): void {
    if (this.readers.has(light)) return
    if (this.readers.size === 0) this.shadows = Array.from({ length: this.limit }, () => new SharedShadow(this.createMapLight()))
    const shares = this.shadows.map((shadow) => ({ shadow, weight: uniform(0).setGroup(renderGroup) }))
    this.readers.set(light, shares)
    light.shadow.shadowNode = shares.reduce<Float>((lit, { shadow, weight }) => lit.sub(weight.mul(shadow.darkness)), float(1))
  }

  detach(light: Light): void {
    const shares = this.readers.get(light)
    if (!shares) return
    this.readers.delete(light)
    light.shadow.shadowNode = undefined
    for (const { shadow } of shares) if (shadow.owner === light) shadow.close()
    if (this.readers.size === 0) this.dispose()
  }

  fit(owners: readonly SharedShadowOwner<Light>[]): void {
    this.drawFor(owners)
    for (const [light, shares] of this.readers) {
      const weight = owners.find((owner) => owner.light === light)?.weight ?? 0
      for (const share of shares) share.weight.value = share.shadow.owner === light ? weight : 0
      // A map that changes size is another texture, and three binds the new one only where a light's own map size
      // changed. These lights draw no map of their own, so theirs says how many times a shared one did.
      light.shadow.mapSize.setScalar(this.resizes)
    }
  }

  /** An owner keeps the map it has; a new one takes a map that nobody has now. */
  private drawFor(owners: readonly SharedShadowOwner<Light>[]): void {
    for (const shadow of this.shadows) {
      if (!owners.some(({ light }) => light === shadow.owner)) shadow.close()
    }
    for (const { light, settings } of owners) {
      const shadow = this.shadows.find(({ owner }) => owner === light) ?? this.shadows.find(({ owner }) => owner === null)
      if (shadow?.draw(light, settings)) this.resizes += 1
    }
  }

  dispose(): void {
    for (const light of [...this.readers.keys()]) this.detach(light)
    for (const shadow of this.shadows) shadow.dispose()
    this.shadows = []
  }
}

/**
 * The shadow maps of a scene that limits them: `limit` for its PointLights and as many for its SpotLights, whatever the
 * number of lights (ADR 0067). Every light that casts reads all the maps of its kind and takes of each as much as a
 * uniform says, so a turn that passes from a light to another changes uniforms and never a shader. The maps of a kind
 * live while a light of it reads them.
 *
 * Attaching or detaching a light does change its shader, and three keeps the ones it built: call the light's
 * `dispose()` after detaching it, which makes three build them again.
 */
export class SharedShadows {
  private readonly points: SharedShadowSet<THREE.PointLight>
  private readonly spots: SharedShadowSet<THREE.SpotLight>

  constructor(readonly limit: number, filter: ShadowFilter = 'soft', keep: Keep = () => {}) {
    this.points = new SharedShadowSet(limit, () => pointMapLight(filter, keep))
    this.spots = new SharedShadowSet(limit, () => spotMapLight(filter, keep))
  }

  /** Makes a light that casts read the shared maps instead of one of its own. */
  attach(light: SharingLight): void {
    if (light instanceof THREE.SpotLight) this.spots.attach(light)
    else this.points.attach(light)
  }

  detach(light: SharingLight): void {
    if (light instanceof THREE.SpotLight) this.spots.detach(light)
    else this.points.detach(light)
  }

  /** Gives each owner a map, drawn from where it stands now; a map with no owner is neither drawn nor read. */
  fit(owners: readonly SharedShadowOwner[]): void {
    this.points.fit(owners.flatMap(({ light, ...owned }) => (light instanceof THREE.SpotLight ? [] : [{ light, ...owned }])))
    this.spots.fit(owners.flatMap(({ light, ...owned }) => (light instanceof THREE.SpotLight ? [{ light, ...owned }] : [])))
  }

  dispose(): void {
    this.points.dispose()
    this.spots.dispose()
  }
}
