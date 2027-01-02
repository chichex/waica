// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from '../component.js'
import { Collider } from '../components/collider.js'
import type { Entity } from '../entity.js'
import type { SceneComponentJson, SceneEntityJson } from '../scene.js'
import { use3dTestEnvironment } from '../test-game-3d.js'
import { FLOOR, physicsFixture, worldOf } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import { table } from './test-compound-collider.js'
import { modelledFixture, solidOf } from './test-model-collider.js'

use3dTestEnvironment()

/** Records who it was told about, by owner name. */
class Hears extends Component {
  static override componentName = 'Hears'
  static log: string[] = []
  override onCollide(other: Entity): void {
    Hears.log.push(`${this.entity.name}<-${other.name}`)
  }
}

const HEARS: SceneComponentJson = { type: 'Hears' }

interface Placement {
  at?: [number, number, number]
  props?: Record<string, unknown>
  rigid?: Record<string, unknown>
  hears?: boolean
}

/** A 4 x 2 x 4 sensor zone (listening unless told otherwise). */
function zone(name: string, { at = [0, 1, 0], props = {}, hears = true }: Placement = {}): SceneEntityJson {
  return {
    name,
    position: at,
    components: [{ type: 'Collider', props: { sensor: true, size: [4, 2, 4], ...props } }, ...(hears ? [HEARS] : [])],
  }
}

/** A unit body, dynamic unless `rigid` says otherwise (not listening unless told so). */
function body(name: string, { at = [0, 1, 0], props = {}, rigid = {}, hears = false }: Placement = {}): SceneEntityJson {
  return {
    name,
    position: at,
    components: [{ type: 'Collider', props }, { type: 'RigidBody', props: rigid }, ...(hears ? [HEARS] : [])],
  }
}

const FLOATING = { gravity: [0, 0, 0] as [number, number, number] }

describe('sensors are the 3D Hitbox (CA-16)', () => {
  it('fires onCollide on the sensor every step while a body overlaps it, and stops when it leaves', async () => {
    Hears.log = []
    const { game, step } = await physicsFixture(
      [zone('Zone', { props: { collidesWith: ['crate'] } }), body('Crate', { props: { layer: 'crate' } })],
      { components: { Hears }, simulation: FLOATING },
    )

    step(3)
    expect(Hears.log).toEqual(['Zone<-Crate', 'Zone<-Crate', 'Zone<-Crate'])

    Hears.log = []
    worldOf(game).recordOf(defined(game.find('Crate')))?.body.setTranslation({ x: 20, y: 1, z: 0 }, true)
    step(2)
    expect(Hears.log).toEqual([])
  })

  it('honors directional interest: only a side whose mask names the other layer is told', async () => {
    Hears.log = []
    const { step } = await physicsFixture(
      [
        zone('Pickup', { props: { layer: 'pickup', collidesWith: [] } }),
        zone('Radar', { at: [0, 1, 0.5], props: { layer: 'radar', collidesWith: ['crate'] } }),
        body('Crate', { props: { layer: 'crate' } }),
      ],
      { components: { Hears }, simulation: FLOATING },
    )

    step(1)

    expect(Hears.log).toEqual(['Radar<-Crate'])
  })

  it('tells both sides of a sensor pair when each names the other', async () => {
    Hears.log = []
    const { step } = await physicsFixture(
      [
        zone('A', { props: { layer: 'team-a', collidesWith: ['team-b'] } }),
        zone('B', { props: { layer: 'team-b', collidesWith: ['team-a'] } }),
      ],
      { components: { Hears }, simulation: FLOATING },
    )

    step(1)

    expect(Hears.log).toEqual(['A<-B', 'B<-A'])
  })
})

describe('sensors and solid colliders (CA-16)', () => {
  it('does not tell a solid collider about a sensor it touches unless it declares a mask itself', async () => {
    Hears.log = []
    const { step } = await physicsFixture(
      [
        zone('Zone', { props: { layer: 'zone' } }),
        body('Plain', { hears: true }),
        body('Declared', { at: [1, 1, 0], props: { collidesWith: ['zone'] }, hears: true }),
      ],
      { components: { Hears }, simulation: FLOATING },
    )

    step(1)

    expect(Hears.log).toContain('Zone<-Plain')
    expect(Hears.log).toContain('Zone<-Declared')
    expect(Hears.log).toContain('Declared<-Zone')
    expect(Hears.log).not.toContain('Plain<-Zone')
  })

  it('never fires onCollide for two solid colliders in contact', async () => {
    Hears.log = []
    const crate = body('Crate', { at: [0, 0.6, 0], props: { collidesWith: ['default'] }, hears: true })
    const { step } = await physicsFixture([FLOOR, crate], { components: { Hears } })

    step(60)

    expect(Hears.log).toEqual([])
  })

  it('detects a fixed collider and a kinematic body inside a sensor on a fixed body whose mask names their layer', async () => {
    Hears.log = []
    const wall: SceneEntityJson = { name: 'Wall', position: [0, 1, 0], components: [{ type: 'Collider', props: { size: [1, 1, 1] } }] }
    const { step } = await physicsFixture(
      [zone('Zone', { props: { collidesWith: ['default'] } }), wall, body('Walker', { at: [1, 1, 0], rigid: { type: 'kinematic' } })],
      { components: { Hears }, simulation: FLOATING },
    )

    step(2)

    expect(Hears.log.filter((line) => line === 'Zone<-Wall')).toHaveLength(2)
    expect(Hears.log.filter((line) => line === 'Zone<-Walker')).toHaveLength(2)
  })

})

describe('a sensor with the default mask (PR #161 review)', () => {
  it('is not told about fixed solids (the level), only about the bodies that move', async () => {
    Hears.log = []
    const wall: SceneEntityJson = { name: 'Wall', position: [0, 1, 0], components: [{ type: 'Collider', props: { size: [1, 1, 1] } }] }
    const { step } = await physicsFixture(
      [zone('Zone'), wall, body('Walker', { at: [1, 1, 0], rigid: { type: 'kinematic' } }), body('Crate', { at: [-1, 1, 0] })],
      { components: { Hears }, simulation: FLOATING },
    )

    step(1)

    expect(Hears.log.sort()).toEqual(['Zone<-Crate', 'Zone<-Walker'])
  })
})

/** Destroys whatever it is told about. */
class Eats extends Component {
  static override componentName = 'Eats'
  static eaten: string[] = []
  override onCollide(other: Entity): void {
    Eats.eaten.push(other.name)
    other.destroy()
  }
}

describe('sensor dispatch survives handlers that change the world (PR #161 review)', () => {
  it('lets onCollide destroy the other entity: no crash, and the rest of the overlap is still reported', async () => {
    Eats.eaten = []
    const { game, step } = await physicsFixture(
      [
        { name: 'Mouth', position: [0, 1, 0], components: [{ type: 'Collider', props: { sensor: true, size: [4, 2, 4] } }, { type: 'Eats' }] },
        body('First', { at: [-1, 1, 0] }),
        body('Second', { at: [1, 1, 0] }),
      ],
      { components: { Eats }, simulation: FLOATING },
    )

    expect(() => step(1)).not.toThrow()

    expect(Eats.eaten.sort()).toEqual(['First', 'Second'])
    expect(game.find('First')).toBeUndefined()
    expect(game.find('Second')).toBeUndefined()
    expect(worldOf(game).bodiesOf(game.entities).map((record) => record.entity.name)).toEqual(['Mouth'])
  })

  it('keeps the sensor flag it was built with: flipping `sensor` on a live Collider changes nothing, not even the sensor count', async () => {
    Hears.log = []
    const { game, step } = await physicsFixture(
      [zone('Zone', { props: { collidesWith: ['crate'] } }), body('Crate', { props: { layer: 'crate' } }), body('Solid', { at: [10, 1, 0] })],
      { components: { Hears }, simulation: FLOATING },
    )
    const solid = defined(game.find('Solid'))
    defined(solid.get(Collider)).sensor = true
    solid.destroy()

    step(1)

    expect(Hears.log).toEqual(['Zone<-Crate'])
    expect(worldOf(game).hasSensors).toBe(true)
  })
})

describe.each(['cylinder', 'mesh', 'hull'] as const)('a %s sensor (issue #466)', (shape) => {
  const sensor = solidOf(shape, { name: 'Zone', position: [0, 0, 0], size: [4, 4, 4], sensor: true, extra: [HEARS] })
  const put = (fixture: Awaited<ReturnType<typeof modelledFixture>>, x: number): void =>
    void worldOf(fixture.game).recordOf(defined(fixture.game.find('Crate')))?.body.setTranslation({ x, y: 0, z: 0 }, true)

  it('hears a body that crosses its surface once per step, until it leaves', async () => {
    Hears.log = []
    const fixture = await modelledFixture([sensor, body('Crate', { at: [2, 0, 0] })], { components: { Hears }, simulation: FLOATING })

    fixture.step(3)
    expect(Hears.log).toEqual(['Zone<-Crate', 'Zone<-Crate', 'Zone<-Crate'])

    put(fixture, 20)
    fixture.step(2)
    expect(Hears.log).toHaveLength(3)
  })

  it(`${shape === 'mesh' ? 'does not hear' : 'hears'} one that is all inside it`, async () => {
    Hears.log = []
    const fixture = await modelledFixture([sensor, body('Crate', { at: [0, 0, 0] })], { components: { Hears }, simulation: FLOATING })

    fixture.step(1)

    expect(Hears.log).toEqual(shape === 'mesh' ? [] : ['Zone<-Crate'])
  })
})

describe('sensors and bodies of several shapes (issue #472)', () => {
  const heard = async (entities: SceneEntityJson[]) => {
    Hears.log = []
    const fixture = await physicsFixture(entities, { components: { Hears }, simulation: FLOATING })
    return (steps: number): string[] => {
      Hears.log = []
      fixture.step(steps)
      return Hears.log
    }
  }
  const moving = (name: string, position: [number, number, number]) => table(name, { position, extra: [{ type: 'RigidBody' }] })

  it('hears a body that only an extra shape of the sensor touches', async () => {
    const sensor = zone('Zone', { props: { size: [1, 1, 1], shapes: [{ shape: 'sphere', radius: 0.5, offset: [5, 0, 0] }] } })

    expect((await heard([sensor, body('Crate', { at: [5.5, 1, 0] })]))(2)).toEqual(['Zone<-Crate', 'Zone<-Crate'])
    expect((await heard([sensor, body('Crate', { at: [2.5, 1, 0] })]))(2)).toEqual([])
  })

  it('hears a body that touches it only with an extra shape', async () => {
    // The zone is 0.4 tall, under the top of the table.
    const steps = await heard([zone('Zone', { at: [0, 0.2, 0], props: { size: [4, 0.4, 4] } }), moving('Table', [2.5, 0, 0])])

    expect(steps(2)).toEqual(['Zone<-Table', 'Zone<-Table'])
  })

  it('hears once per step, however many shapes of the two overlap, both ways', async () => {
    const parts = { shapes: [{ size: [4, 2, 1] }, { shape: 'sphere', radius: 1 }] }
    const steps = await heard([
      zone('Zone', { props: { ...parts, layer: 'zone', collidesWith: ['default'] } }),
      { ...moving('Table', [0, 1, 0]), components: [...(table('Table', { collidesWith: ['zone'] }).components ?? []), { type: 'RigidBody' }, HEARS] },
    ])

    expect(steps(1)).toEqual(['Zone<-Table', 'Table<-Zone'])
    expect(steps(3)).toHaveLength(6)
  })

  it('tells both of two sensors once each', async () => {
    const sensor = (name: string) => zone(name, { props: { shapes: [{ size: [1, 3, 1] }, { size: [3, 1, 1] }] } })

    expect((await heard([sensor('A'), sensor('B')]))(1)).toEqual(['A<-B', 'B<-A'])
  })

  it('says no more when another shape joins an overlap that goes on', async () => {
    const pusher = { ...moving('Table', [2.95, 0, 0]), components: [...(table('Table').components ?? []), { type: 'RigidBody', props: { velocity: [-3, 0, 0] } }] }
    // The legs at the near side are in it from the start; those at the far side, 1.8 away, 36 steps later.
    const steps = await heard([zone('Zone', { at: [0, 0.2, 0], props: { size: [4, 0.4, 4] } }), pusher])

    for (let step = 0; step < 60; step += 1) expect(steps(1)).toEqual(['Zone<-Table'])
  })
})

/** Turns the body of the Crate off as soon as it is told of anything. */
class SwitchesOff extends Component {
  static override componentName = 'SwitchesOff'
  override onCollide(other: Entity): void {
    const crate = this.entity.name === 'Crate' ? this.entity : other
    if (crate.name === 'Crate') defined(crate.get(Collider)).enabled = false
  }
}

/** Takes the other's body out, or builds it again, by the engine's own calls. */
class Reaches extends Component {
  static override componentName = 'Reaches'
  static does: 'attach' | 'detach' = 'detach'
  override onCollide(other: Entity): void {
    this.game.physics[Reaches.does](other)
  }
}

const twoZones = (first: string): SceneEntityJson[] => [
  { name: 'First', position: [0, 1, 0], components: [{ type: 'Collider', props: { sensor: true, size: [4, 2, 4], layer: 'zone', collidesWith: ['crate'] } }, { type: first }] },
  zone('Second', { props: { layer: 'zone', collidesWith: ['crate'] } }),
  body('Crate', { props: { layer: 'crate', collidesWith: ['zone'] } }),
]

describe('a body turned off while sensors overlap it (issue #573)', () => {
  it('is told of no more, with no notice of its leaving', async () => {
    Hears.log = []
    const { game, step } = await physicsFixture(twoZones('Hears'), { components: { Hears }, simulation: FLOATING })
    step(1)
    expect(Hears.log).toEqual(['First<-Crate', 'Second<-Crate'])
    Hears.log = []

    defined(game.find('Crate')?.get(Collider)).enabled = false
    step(2)

    expect(Hears.log).toEqual([])
  })

  it('gets and causes none of the pairs left in the step whose handler turned it off', async () => {
    Hears.log = []
    const entities = twoZones('SwitchesOff')
    defined(defined(entities[2]).components).push(HEARS)
    const { step } = await physicsFixture(entities, { components: { Hears, SwitchesOff }, simulation: FLOATING })

    step(1)

    expect(Hears.log).toEqual([])
  })

  it.each(['attach', 'detach'] as const)('still gets them after a %s inside a handler', async (call) => {
    Hears.log = []
    Reaches.does = call
    const { step } = await physicsFixture(twoZones('Reaches'), { components: { Hears, Reaches }, simulation: FLOATING })

    step(1)

    expect(Hears.log).toEqual(['Second<-Crate'])
  })
})

describe('sensor timing (CA-16)', () => {
  it('sees what happens this step: a falling body is reported on the step it first overlaps', async () => {
    Hears.log = []
    const { game, step } = await physicsFixture([zone('Zone', { at: [0, 2, 0] }), body('Crate', { at: [0, 6, 0] })], {
      components: { Hears },
    })
    const crate = game.find('Crate')
    let firstHeard = -1
    let yWhenHeard = Number.NaN
    for (let frame = 1; frame <= 120 && firstHeard < 0; frame += 1) {
      step(1)
      if (Hears.log.length > 0) {
        firstHeard = frame
        yWhenHeard = crate?.position.y ?? Number.NaN
      }
    }

    expect(firstHeard).toBeGreaterThan(1)
    // The zone spans y in [1, 3]; the box (half height 0.5) first touches it when its centre drops below 3.5.
    expect(yWhenHeard).toBeLessThanOrEqual(3.5)
    expect(yWhenHeard).toBeGreaterThan(3.5 - 0.5)
  })
})
