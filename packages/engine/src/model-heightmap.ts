import { createMatteHeightmapMaterial } from './model-matte.js'
import * as THREE from 'three/webgpu'
import { fitHeightmap } from './assets/heightmap-mesh.js'
import type { HeightmapImage } from './assets/heightmap-png.js'
import type { ModelGeometry } from './assets/model-geometry.js'
import type { Component } from './component.js'
import { Collider } from './components/collider.js'
import type { Model } from './components/model.js'
import { RigidBody } from './components/rigid-body.js'
import { groundTextureLabel, heightmapConflicts, heightmapLabel, readHeightmapFields, resolveGroundAsset, type HeightmapFields } from './heightmap-fields.js'
import { reportRejection } from './report-rejection.js'

type GroundMaterial = THREE.MeshStandardNodeMaterial
const grounds = new WeakMap<Component, ModelHeightmap | null>()

export const hasHeightmap = (component: Component): boolean => grounds.has(component)

/** Drop explicitly authored options that would draw a different Model, even when they equal defaults. */
export function heightmapModelProps(props: object, name: string): object {
  if (!Object.hasOwn(props, 'heightmap')) return props
  const excluded = heightmapConflicts(props)
  if (excluded.length === 0) return props
  console.warn(`[waica] "${name}": its Model heightmap ignores ${excluded.join(', ')}`)
  return Object.fromEntries(Object.entries(props).filter(([key]) => !excluded.includes(key)))
}

export function placeHeightmap(model: Model): boolean {
  if (!hasHeightmap(model)) return false
  model.root?.position.copy(model.entity.position)
  return true
}

export function dropHeightmap(model: Model): void {
  grounds.get(model)?.dispose()
  grounds.delete(model)
}

export function heightmapSurface(model: Component) {
  const ground = grounds.get(model)
  if (ground?.surface) return { state: 'ready', geometry: ground.surface, translationOnly: true } as const
  if (ground?.loading) return { state: 'loading', reason: 'the heightmap is still loading' } as const
  return { state: 'refused', reason: 'the heightmap could not be built' } as const
}

export function inspectHeightmap(model: Model) {
  if (!hasHeightmap(model)) return undefined
  return grounds.get(model)?.inspect() ?? { heightmap: heightmapLabel(model.heightmap), matte: model.matte, resolution: null }
}

function hasOtherDrawing(model: Model): boolean {
  return model.src !== '' || model.shape !== 'box' || model.size !== 1 || model.copies !== '' ||
    model.lighter.length > 0 || model.drawDistance > 0 || model.wind > 0 || model.windSpeed !== 0.5 || model.windMaterials.length > 0
}

/** Claims Models with a heightmap, even if their fields are invalid and nothing can be drawn. */
export function buildHeightmap(model: Model, root: THREE.Group, wroteColor: boolean): boolean {
  if (!Object.hasOwn(model, 'heightmap')) return false
  const { heightmap, width, length, maxHeight, texture, texturePeriod } = model
  const read = readHeightmapFields({ heightmap, width, length, maxHeight, texture, texturePeriod, ...(wroteColor ? { color: model.color } : {}) })
  if (!read.fields) {
    grounds.set(model, null)
    console.warn(`[waica] "${model.entity.name}": its Model has no ground: ${read.problem}`)
    return true
  }
  if (hasOtherDrawing(model)) console.warn(`[waica] "${model.entity.name}": its ground ignores the other Model source and drawing options`)
  const ground = new ModelHeightmap(model, root, read.fields)
  grounds.set(model, ground)
  model.game.scene.add(root)
  placeHeightmap(model)
  ground.load()
  return true
}

/** The fitted mesh and material belong to the Model instance, not the decoded source in the cache. */
class ModelHeightmap {
  private mesh: THREE.Mesh<THREE.BufferGeometry, GroundMaterial | THREE.MeshLambertNodeMaterial> | null = null
  private texture: THREE.Texture | null = null
  private resolution: { width: number; height: number } | null = null
  private retired = false
  surface: ModelGeometry | null = null
  loading = true

  constructor(
    private readonly model: Model,
    private readonly root: THREE.Group,
    private readonly fields: HeightmapFields,
  ) {}

  load(): void {
    const { game, entity } = this.model
    this.loadTexture()
    reportRejection(game.assets.heightmap(this.fields.heightmap, game.registry?.resolveAsset).then((image) => {
      if (this.retired) return
      if (image) {
        // By now all authored components have been added, regardless of their order.
        // Register the Collider while loading so physics handles this like a late glTF mesh.
        if (!entity.has(Collider) && !entity.has(RigidBody)) entity.add(Collider, { shape: 'mesh' })
        this.install(image)
      } else this.discardTexture()
      this.loading = false
      placeHeightmap(this.model)
      game.physics.modelChanged(entity)
    }), 'heightmap insertion')
  }

  private loadTexture(): void {
    const { game } = this.model
    const { texture } = this.fields
    if (!texture) return
    const label = groundTextureLabel(texture)
    try {
      const resolve = game.registry?.resolveAsset
      const url = resolve ? resolveGroundAsset(texture, resolve) : texture
      this.texture = game.assets.texture(url, label).texture
      this.texture.wrapS = this.texture.wrapT = THREE.RepeatWrapping
    } catch {
      console.warn(`[waica] assets: could not resolve ground texture "${label}"`)
    }
  }

  private discardTexture(): void {
    this.texture?.dispose()
    this.texture = null
  }

  private install(image: HeightmapImage): void {
    const { castShadows, receiveShadows } = this.model
    const { geometry, surface } = fitHeightmap(image, this.fields)
    const material = this.model.matte ? createMatteHeightmapMaterial(this.fields.color, this.texture) : new THREE.MeshStandardNodeMaterial({ color: this.fields.color, map: this.texture })
    this.mesh = new THREE.Mesh(geometry, material)
    this.mesh.castShadow = castShadows
    this.mesh.receiveShadow = receiveShadows
    this.surface = surface
    this.resolution = { width: image.width, height: image.height }
    this.root.add(this.mesh)
  }

  inspect() {
    const { heightmap, width, length, maxHeight, color, texture, texturePeriod } = this.fields
    return { heightmap: heightmapLabel(heightmap), width, length, maxHeight, material: texture ? { texture: groundTextureLabel(texture) } : { color }, texturePeriod, matte: this.model.matte, resolution: this.resolution }
  }

  dispose(): void {
    this.retired = true
    this.mesh?.removeFromParent()
    this.mesh?.geometry.dispose()
    this.mesh?.material.dispose()
    this.discardTexture()
    this.mesh = null
    this.surface = null
  }
}
