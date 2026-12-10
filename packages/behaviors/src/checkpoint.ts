import { Component, THREE, type Entity, type ParamSpec, type SaveValue, type Vec3Json } from '@waica/engine'
import { isPlayer } from './player-identity.js'
import { Respawnable } from './respawnable.js'

/**
 * A place the player comes back to (issue #181 CA-21, D-3). When the player
 * overlaps this entity's trigger — a sensor Collider in 3D, a Hitbox in 2D —
 * it becomes the active checkpoint, every other one turns inactive, and the
 * player's Respawnable respawns at this entity's position — moved by
 * `spawnOffset` in its local frame — from then on. Runs in both spaces.
 *
 * The active one is kept in a Save (issue #300, ADR 0037): loading it makes
 * this checkpoint active again and puts the player at its spawn point. With
 * `autosave`, touching it also saves the game to the autosave slot.
 */
export class Checkpoint extends Component {
  static override componentName = 'Checkpoint'
  static override transient = ['active']
  static override params = {
    spawnOffset: { label: 'Spawn offset', kind: 'vector3' },
    autosave: { label: 'Save on touch' },
  } satisfies Record<string, ParamSpec>

  /** True for the checkpoint the player touched last. */
  active = false
  /**
   * Where the player respawns, from this entity's position. In 3D it is in
   * the entity's local frame, turned and scaled with it like a Collider's
   * offset: a banner hung on a wall keeps its origin on the wall and its
   * spawn on the floor in front of it. In 2D it is in world units, like a
   * Hitbox's or a Solid's offset, whatever the node's scale or rotation.
   */
  spawnOffset: Vec3Json = [0, 0, 0]
  /** Saves the game to the autosave slot (`game.saves.autosave()`) each time the player makes this the active checkpoint. */
  autosave = false

  override onCollide(other: Entity): void {
    if (this.active || !isPlayer(other)) return
    this.activate(other)
    if (this.autosave) this.game.saves.autosave()
  }

  /** Only the active checkpoint keeps anything: which one the player touched last. */
  override saveState(): SaveValue | undefined {
    return this.active ? { active: true } : undefined
  }

  /** The saved active checkpoint: active again, with the player's Respawnable sent to its spawn point. */
  override restoreState(state: SaveValue): void {
    if (typeof state !== 'object' || state === null || Array.isArray(state) || state['active'] !== true) return
    const player = this.game.entities.find(isPlayer) ?? null
    this.activate(player)
    player?.get(Respawnable)?.respawn()
  }

  /** Makes this the only active checkpoint and, with a player, its respawn point. */
  private activate(player: Entity | null): void {
    for (const entity of this.game.entities) {
      const checkpoint = entity.get(Checkpoint)
      if (checkpoint && checkpoint !== this) checkpoint.active = false
    }
    this.active = true
    player?.get(Respawnable)?.setSpawn(this.spawnPoint())
  }

  /** This entity's position plus its spawnOffset: turned and scaled by its node in 3D, as authored in 2D. */
  private spawnPoint(): THREE.Vector3 {
    const [x, y, z] = this.spawnOffset
    const offset = new THREE.Vector3(x, y, z)
    const { node } = this.entity
    if (this.game.space === '3d') offset.multiply(node.scale).applyQuaternion(node.quaternion)
    return offset.add(this.entity.position)
  }
}
