import type * as THREE from 'three/webgpu'
import { Component } from '../component.js'
import { ModelMaterials } from '../model-materials.js'
import { readModelMatte } from '../model-matte.js'
import { LiveWind, readModelWind, type ModelWind } from '../model-wind.js'

/** What a Model is drawn with that its file does not say (issue #490, ADR 0083): the wind of the scene and the materials of the game. */
export abstract class ModelLook extends Component {
  protected readonly _materials = new ModelMaterials(new LiveWind(() => this.game.time.now))
  protected _matte = false
  /** The last problem warned of in each field, so a game that assigns the same wrong value at every step does not fill the console. */
  private readonly _warned = new Map<string, string | null>()

  /**
   * How far the wind takes the top of the Model to each side, in world units
   * (metres), whatever its scale; its base stays still. 0, the default, is no
   * wind. It moves the copies, the lighter versions and the shadows too, by the
   * time of the game, so a pause stops it; a click and a Collider do not follow
   * it. A malformed value warns, and counts as 0.
   */
  get wind(): number {
    return this._materials.wind.wind
  }
  set wind(value: number) {
    this._materials.wind.wind = this.readWind('wind', value).wind
    this.dress()
  }

  /** How many times a second the wind takes it to one side and back, 0.5 by default. A new one moves it at once to another point of its sway. A malformed value warns, and counts as the default. */
  get windSpeed(): number {
    return this._materials.wind.windSpeed
  }
  set windSpeed(value: number) {
    this._materials.wind.windSpeed = this.readWind('windSpeed', value).windSpeed
  }

  /**
   * The materials of the file that the wind moves, by their names in it, as the
   * leaves of a tree and not its trunk; an empty list, the default, is all of
   * them. They are looked for in the file of each lighter version too, and one
   * that is not there warns. A basic shape has no names, and moves whole. A
   * malformed value warns, and counts as an empty list.
   */
  get windMaterials(): readonly string[] {
    return this._materials.wind.windMaterials
  }
  set windMaterials(value: readonly string[]) {
    this._materials.wind.windMaterials = this.readWind('windMaterials', value).windMaterials
    this.dress()
  }

  /**
   * Draws the Model with a material of the game's, as a node material (TSL) of
   * its own, in place of the ones of its file or its shape; with a `name`, only
   * of the ones the file calls so, which then win over the one with no name. It
   * can be called before the file arrives, and it stays for whatever the Model
   * draws from then on: its copies, its lighter versions, its shadow, another
   * `src`. There is no way back to the materials of the file but another
   * material. The wind does not move it. Another scene has other Models, so its
   * own component asks again. The game owns the material: it may give it to many
   * Models, and it disposes it.
   */
  setMaterial(material: THREE.Material, name?: string): void {
    this._materials.give(material, name ?? null)
    this.dress()
  }

  /**
   * Whether this Model draws matte (Lambert: no highlights, and no light from the Environment Light).
   * Only literal `true` enables it. A new value redresses the Model at once; a ground reads it when it is built.
   */
  get matte(): boolean {
    return this._matte
  }
  set matte(value: unknown) {
    const { matte, problem } = readModelMatte(value)
    this.warnOnce('matte', problem === null ? null : `a field of its Model counts as false: ${problem}`)
    if (matte === this._matte) return
    if (this.hasBuiltGround()) {
      this.warnOnce('matte:ground', 'the matte of a ground is read when the ground is built; this change is ignored')
      return
    }
    this._matte = matte
    this.dress()
  }

  protected hasBuiltGround(): boolean {
    return false
  }

  /** Gives its meshes what they have to be drawn with, if there is any. */
  protected abstract dress(): void

  protected warnOnce(field: string, problem: string | null): void {
    if (problem === (this._warned.get(field) ?? null)) return
    this._warned.set(field, problem)
    if (problem !== null) console.warn(`[waica] "${this.entity.name}": ${problem}`)
  }

  /** Reads one field, after warning of what is wrong with it. */
  private readWind(field: keyof ModelWind, value: unknown): ModelWind {
    const { problems: [problem], ...read } = readModelWind({ [field]: value })
    this.warnOnce(field, problem === undefined ? null : `a field of the wind of its Model counts as left out: ${problem}`)
    return read
  }
}
