import {
  Component,
  Entity,
  StateMachine,
  type AnchoredPieceHandle,
  type StateJson,
  type TimerHandle,
} from '@waica/engine'
import { anchorHeight } from './anchor-height.js'
import { pendingKnockback } from './knockback-3d.js'

/**
 * Below this, current is treated as exactly zero. Repeated fractional
 * damage (e.g. ten hits of 0.1 against max: 1) can leave a floating-point
 * residual — Math.max(0, current - amount) only clamps values that land
 * at or below zero, not tiny positive ones — that current === 0 would
 * otherwise miss forever, leaving the entity undead at 0 HP.
 */
const DEATH_EPSILON = 1e-9

/** Seconds each blink phase lasts while invulnerable: 10 Hz on/off. */
const BLINK_PERIOD = 0.1

/** Seconds of Game Time a damage number lives (issue #72, CA-13). */
const DAMAGE_NUMBER_SECONDS = 0.8

/** What `blocked` carries on `game.events`. */
export interface BlockedEvent {
  /** Who blocked the hit. */
  entity: Entity
  /** The damage the hit came with, before any component changed it. */
  amount: number
  /** Whatever dealt it, when it was named: a projectile, not its shooter. */
  source?: Entity
}

/** Whether a `blocked` payload really carries a blocked hit: `game.events` hands handlers `unknown`. */
export function isBlockedEvent(payload: unknown): payload is BlockedEvent {
  if (typeof payload !== 'object' || payload === null) return false
  const source: unknown = Reflect.get(payload, 'source')
  if (source !== undefined && !(source instanceof Entity)) return false
  return Reflect.get(payload, 'entity') instanceof Entity && typeof Reflect.get(payload, 'amount') === 'number'
}

/**
 * Where a 'signal:death' from `current` could land: the targets of every
 * death edge on the current state or on '*'. Mirrors the merge
 * nextTransition performs.
 */
export function deathTargets(states: Record<string, StateJson>, current: string): string[] {
  const edges = [...(states[current]?.transitions ?? []), ...(states['*']?.transitions ?? [])]
  return edges.filter((transition) => transition.on === 'signal:death').map((t) => t.to)
}

/**
 * Whether a state graph reacts to death on its own: a 'signal:death' edge
 * on the current state or on '*'. Mirrors the merge nextTransition performs,
 * because StateMachine.signal is fire-and-forget — it cannot report whether
 * anybody handled the signal, so the graph is asked statically instead.
 *
 * Declaring an edge is not the same as taking it: nextTransition returns the
 * FIRST firing edge, so a death edge listed after another edge that also
 * fires loses the race and the signal is dropped. That is why signalling is
 * followed by a check on Health's first eligible update after StateMachine.
 */
export function declaresDeathHandling(
  states: Record<string, StateJson>,
  current: string,
): boolean {
  return deathTargets(states, current).length > 0
}

/**
 * How much punishment an entity takes before it dies. Deliberately separate
 * from Hazard's "hurts on touch": an enemy is both, a spike is only the
 * hazard, and a projectile targets only what can be hurt.
 *
 * There is no kill(): lethality is arithmetic, so damage(Infinity) is the
 * only death path and every death goes through the same policy.
 *
 * The entity's other components can lower, raise or block a finite hit
 * before it lands, through `modifyDamage` (issue #413).
 */
export class Health extends Component {
  static override componentName = 'Health'
  static override updateAfter: readonly string[] = ['StateMachine']
  static override params = {
    max: { label: 'Max health', min: 1, max: 20, step: 1 },
    invulnerability: { label: 'Invulnerability', min: 0, max: 5, step: 0.1 },
    stat: { label: 'Stat', ref: 'stat' as const },
    hurtSound: { label: 'Hurt sound', ref: 'sound' as const },
    damageNumber: { label: 'Damage number', ref: 'ui' as const },
    healthBar: { label: 'Health bar', ref: 'ui' as const },
  }
  static override transient = [
    'current',
    'deathPending',
    'expectedStates',
    'lastDamageSource',
    'windowHandle',
    'blinkHandle',
    'guardHandle',
    'healthBarHandle',
  ]

  max = 3
  /** Seconds of immunity granted by taking a hit. 0 disables i-frames. */
  invulnerability = 0
  /**
   * Stat that mirrors `current` (a HUD binds to it with `{{stat}}`). Empty
   * publishes nothing: the stat is the project's to declare.
   */
  stat = ''
  /** Sound played at this entity's position on every accepted hit. Empty plays nothing (CA-12). */
  hurtSound = ''
  /** UI piece shown over this entity on every accepted hit, with `{{amount}}`. Empty shows nothing. */
  damageNumber = ''
  /** UI piece shown over this entity below max health, with `{{current}}`/`{{max}}`. Empty shows nothing. */
  healthBar = ''

  /** Health left; 0 is dead. Filled in from max on ready. */
  current = 0
  /** Whoever dealt the last accepted hit, for the state that reacts to it. */
  lastDamageSource: Entity | undefined

  /**
   * The open invulnerability window, on `game.time`. Null once
   * `closeWindow()` has run. A window ended by owner destroy or scene
   * unload instead of a natural close never runs `closeWindow()` — cancellation
   * runs no callback — so this can also be present but inactive; `blinking`
   * and `inspectState().invulnerable` both read through `.active`/`.remaining`,
   * so that case still reports correctly.
   */
  private windowHandle: TimerHandle | null = null
  /**
   * The 10 Hz blink toggle, on `game.time`. Null once `closeWindow()` has
   * run, same asymmetry as `windowHandle`: a window cancelled by owner
   * destroy or scene unload leaves this present but inactive instead.
   */
  private blinkHandle: TimerHandle | null = null
  /** A window opened by guard(): invulnerable like a hit's, but without the blink (issue #181). */
  private guardHandle: TimerHandle | null = null
  /**
   * The healthBar instance while the entity is hurt but alive (issue #72,
   * CA-15); null at full health, at 0 and before the first hit. One the
   * engine removed with its entity or its scene reads `alive: false`.
   */
  private healthBarHandle: AnchoredPieceHandle | null = null

  /** Whether the node is being flashed: exactly while a window is open. */
  get blinking(): boolean {
    return this.windowHandle?.active ?? false
  }

  /** Whether damage is ignored right now: a hit's window or a guard() window is open. */
  get invulnerable(): boolean {
    return this.blinking || (this.guardHandle?.active ?? false)
  }

  /** Whether the signalled death must be checked on this component's next update. */
  private deathPending = false
  /** States the death signal was supposed to reach. */
  private expectedStates: string[] = []

  /**
   * What a Runtime Snapshot shows: the authored values, the live ones, and
   * the last source by name — projecting the whole Entity would drag its
   * scene node along and bury the numbers that matter.
   */
  override inspectState(): Record<string, unknown> {
    // The push a 3D hit started, while it lasts (issue #181): absent otherwise, so a 2D snapshot reads as before.
    const knockback = pendingKnockback(this.entity)
    return {
      ...(knockback && { knockback }),
      max: this.max,
      invulnerability: this.invulnerability,
      stat: this.stat,
      current: this.current,
      invulnerable: Math.max(this.windowHandle?.remaining ?? 0, this.guardHandle?.remaining ?? 0),
      blinking: this.blinking,
      lastDamageSource: this.lastDamageSource?.name ?? null,
    }
  }

  override onReady(): void {
    // The inspector has no min clamp on max, so an authored 0 (or a
    // negative value) is reachable. Without this, current lands at <= 0
    // and stays there forever: damage() early-returns while current <= 0,
    // so die() is never reached — permanently invulnerable instead of
    // already dead.
    this.current = Math.max(0, this.max)
    this.publish()
    if (this.current === 0) this.die()
  }

  override onUpdate(): void {
    // The invulnerability window and its blink now run entirely on
    // game.time (ADR 0017, CA-11): this no longer drives either.
    if (this.deathPending) {
      this.deathPending = false
      this.settleDeath()
    }
  }

  /**
   * Makes good on a death the graph said it would handle. Signalling is
   * fire-and-forget, so "it declared an edge" is a promise, not a receipt:
   * if the machine is not in one of the states that edge led to and the
   * entity is still dead, nobody took it and the destroy fallback applies
   * after all. Being healed back up counts as handled — a project that
   * revives on death did resolve it, just not by changing state.
   */
  private settleDeath(): void {
    const expected = this.expectedStates
    this.expectedStates = []
    if (!this.entity.alive || this.current > 0) return
    const machine = this.entity.get(StateMachine)
    if (machine && expected.includes(machine.current)) return
    this.entity.destroy()
  }

  /**
   * Takes `amount` off unless already dead or still invulnerable, then opens
   * the invulnerability window. `source` is whatever dealt the damage, for
   * listeners that care who hit them.
   *
   * The entity's components change a finite `amount` first. A hit they leave
   * nothing of is blocked: it emits 'blocked' and does nothing else. An
   * infinite one asks none of them, so nothing blocks a fall or a crush.
   */
  damage(amount: number, source?: Entity): void {
    // Written as !(amount > 0) rather than amount <= 0 so NaN is rejected
    // too — every NaN comparison is false, so amount <= 0 lets it through
    // and poisons current (NaN - anything is NaN, and every guard against
    // it is false forever after).
    if (!(amount > 0) || this.current <= 0 || this.invulnerable) return
    const dealt = this.modifiedDamage(amount, source)
    if (dealt === 0) {
      const blocked: BlockedEvent = { entity: this.entity, amount, source }
      this.game.events.emit('blocked', blocked)
      return
    }
    this.current = Math.max(0, this.current - dealt)
    if (this.current < DEATH_EPSILON) this.current = 0
    this.lastDamageSource = source
    this.publish()
    this.syncHealthBar()
    this.game.events.emit('damage', {
      entity: this.entity,
      amount: dealt,
      current: this.current,
      source,
    })
    if (this.hurtSound) this.game.audio.play(this.hurtSound, { at: this.entity })
    this.showDamageNumber(dealt)
    this.openWindow()
    if (this.current === 0) {
      this.die()
      return
    }
    // Fire-and-forget, like death: a graph with no 'signal:hurt' edge simply
    // ignores it, so a stunned/knocked-back reaction is the role's to add.
    this.entity.get(StateMachine)?.signal('hurt')
  }

  /**
   * What the entity's components leave of a finite hit, 0 when they block
   * it. The first one to leave nothing above 0 ends it, so a later one
   * cannot bring a blocked hit back.
   */
  private modifiedDamage(amount: number, source?: Entity): number {
    if (!Number.isFinite(amount)) return amount
    let left = amount
    for (const component of [...this.entity.components]) {
      left = component.modifyDamage?.(left, source) ?? left
      // !(left > 0), as in damage(): a NaN blocks instead of poisoning current.
      if (!(left > 0)) return 0
    }
    return left
  }

  /**
   * Ignores damage for `seconds` without blinking (issue #181 CA-14: a
   * roll's invulnerability). A new guard replaces an open one; 0 or less
   * opens none. Owned by the entity, so its destruction cancels it.
   */
  guard(seconds: number): void {
    if (!(seconds > 0)) return
    this.guardHandle?.cancel()
    this.guardHandle = this.game.time.after(seconds, () => {
      this.guardHandle = null
    }, { owner: this.entity })
  }

  /** Gives health back, capped at max. heal(Infinity) is a full restore. */
  heal(amount: number): void {
    if (amount <= 0) return
    this.current = Math.min(this.max, this.current + amount)
    this.publish()
    this.syncHealthBar()
  }

  /** Mirrors current into the named stat, when one is named. */
  private publish(): void {
    if (this.stat) this.game.stats.set(this.stat, this.current)
  }

  /**
   * Floats the damageNumber piece over the entity for an accepted hit
   * (issue #72, CA-13). Called before die(), so a killing blow's number is
   * already attached when the entity goes, and lingers where it stood for
   * its own 0.8 s. A non-finite amount (OutOfBounds' Infinity) has no number
   * worth showing.
   */
  private showDamageNumber(amount: number): void {
    if (!this.damageNumber || !Number.isFinite(amount)) return
    this.game.ui.attach(this.damageNumber, this.entity, {
      offset: [0, anchorHeight(this.entity)],
      seconds: DAMAGE_NUMBER_SECONDS,
      values: { amount },
    })
  }

  /**
   * Keeps the healthBar piece in step with current (issue #72, CA-15): none
   * at full health; attached by the first hit that leaves the entity below
   * max, then updated in place through `set` by every later hit or heal;
   * removed once current is back at max, or at 0 (die() removes it too).
   */
  private syncHealthBar(): void {
    if (!this.healthBar) return
    if (this.current <= 0 || this.current >= this.max) {
      this.removeHealthBar()
      return
    }
    const bar = this.healthBarHandle
    if (bar?.alive) {
      bar.set('current', this.current)
      bar.set('max', this.max)
      return
    }
    this.healthBarHandle = this.game.ui.attach(this.healthBar, this.entity, {
      offset: [0, anchorHeight(this.entity)],
      values: { current: this.current, max: this.max },
    })
  }

  private removeHealthBar(): void {
    this.healthBarHandle?.remove()
    this.healthBarHandle = null
  }

  /**
   * Opens a fresh invulnerability window on `game.time`, starting visible:
   * `after(invulnerability)` closes it, and `every(0.1)` flashes the node
   * at 10 Hz for as long as it stays open (CA-11). `invulnerability <= 0`
   * schedules nothing and touches no `game.time` at all — the window never
   * opens. Both are owned by this entity, so `Entity.destroy()` cancels
   * them immediately mid-window.
   *
   * The `invulnerability <= 0` check below runs once, here, before either
   * handle is touched — it is not re-checked later. So lowering
   * `invulnerability` to 0 while a window is already open does not close it
   * early: that window keeps blinking and rejecting damage until it runs
   * its normal course. Deliberate, not a bug: nothing re-reads
   * `invulnerability` once a window is open.
   */
  private openWindow(): void {
    if (this.invulnerability <= 0) return
    this.entity.node.visible = true
    this.windowHandle = this.game.time.after(
      this.invulnerability,
      () => this.closeWindow(),
      { owner: this.entity },
    )
    this.blinkHandle = this.game.time.every(
      BLINK_PERIOD,
      () => this.toggleBlink(),
      { owner: this.entity },
    )
  }

  /** Cancels the blink and restores visibility the moment the window closes. */
  private closeWindow(): void {
    this.blinkHandle?.cancel()
    this.blinkHandle = null
    this.windowHandle = null
    this.entity.node.visible = true
  }

  /** The 10 Hz flash while a window is open: openWindow() starts it visible, so a plain toggle lands on the right phase every time. */
  private toggleBlink(): void {
    this.entity.node.visible = !this.entity.node.visible
  }

  /**
   * Announces the death, then lets the role decide — but only if it says it
   * can: a graph with no death edge would swallow the signal silently, so
   * destroying is the fallback rather than the exception.
   */
  private die(): void {
    // The killing blow opened a window like any other hit; cancel it here
    // (running no callback, per game.time's cancel contract) rather than
    // let it run its course. The death pose must hold steady, and a
    // revived entity starts without leftover immunity.
    this.windowHandle?.cancel()
    this.windowHandle = null
    this.blinkHandle?.cancel()
    this.blinkHandle = null
    this.entity.node.visible = true
    // Before 'death' goes out, even when a death state keeps the entity
    // alive: a dead entity shows no bar (CA-15).
    this.removeHealthBar()
    this.game.events.emit('death', { entity: this.entity })
    const machine = this.entity.get(StateMachine)
    const targets = machine ? deathTargets(machine.states, machine.current) : []
    if (machine && targets.length > 0) {
      machine.signal('death')
      // Trust, then verify: the deterministic schedule puts Health after the
      // machine, so its first eligible update can settle this without an
      // authored-order grace period.
      this.expectedStates = targets
      this.deathPending = true
      return
    }
    this.entity.destroy()
  }
}
