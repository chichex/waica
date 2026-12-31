import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject, type ProjectValidationReport } from './validation.js'

// Issues #460 and #465, ADR 0068 and ADR 0073: an Animator's layers, checked on
// their own and against the bones and the clips of its glbs.

const here = path.dirname(fileURLToPath(import.meta.url))
// The engine's rig: bones root, leg.L and leg.R; clips idle, walk and jump.
const RIG = path.resolve(here, '../../engine/fixtures/rig.glb')
const MOVES = 'src/art/moves.gltf'
const TWINS = 'src/art/twins.gltf'
const PREFAB = 'src/characters/hero.character.json'
const SCENE = 'src/scenes/main.scene.json'

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

/** An animation file with one clip, `wave`, on the left leg. */
const WAVE = JSON.stringify({
  asset: { version: '2.0' },
  scenes: [{ nodes: [0] }],
  nodes: [{ name: 'leg.L' }],
  animations: [{ name: 'wave', channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }], samplers: [{ input: 0, output: 1 }] }],
})

/** A Model whose one bone has the name of a node before it, so three's loader calls it `handr_1`. */
const TWO_HANDS = JSON.stringify({
  asset: { version: '2.0' },
  scenes: [{ nodes: [0, 1] }],
  nodes: [{ name: 'hand.r' }, { name: 'hand.r' }],
  skins: [{ joints: [1] }],
})

/** Validates a project whose hero prefab has an Animator of the given props, with an instance in the scene for each set of overrides. */
async function validate(animator: Record<string, unknown>, instances: readonly Record<string, unknown>[] = [], src = 'src/art/rig.glb'): Promise<ProjectValidationReport> {
  const components = [{ type: 'Model', props: { src } }, { type: 'Animator', props: animator }]
  const entities = instances.map((overrides, index) => ({ name: `Hero ${index}`, prefab: 'characters/hero', overrides }))
  const project = await makeProject({
    'src/art/rig.glb': new Uint8Array(await readFile(RIG)),
    [MOVES]: WAVE,
    [TWINS]: TWO_HANDS,
    [PREFAB]: JSON.stringify({ waicaPrefab: 1, type: 'character', components }),
    [SCENE]: JSON.stringify({ waicaScene: 3, render: { space: '3d' }, camera: { kind: 'perspective' }, entities }),
  })
  roots.push(project)
  return validateProject(project)
}

const LAYER_CODES = ['invalid-layer', 'missing-layer-bone', 'missing-clip']
const found = (result: ProjectValidationReport) => result.findings.filter(({ code }) => LAYER_CODES.includes(code)).map(({ severity, code, file, ref }) => ({ severity, code, file, ref }))
const messages = (result: ProjectValidationReport) => result.findings.filter(({ code }) => LAYER_CODES.includes(code)).map(({ message }) => message)

describe('validate_project checks the shape of an Animator’s layers (issue #460)', () => {
  it('reports each malformed layer once, and still checks the rest', async () => {
    const layers = {
      Empty: null,
      Boneless: {},
      Bare: { bones: [] },
      Text: { bones: 'leg.L' },
      Number: { bones: [5] },
      Null: { bones: [null] },
      Clip: { bones: ['leg.L'], clip: 5 },
      Fine: { bones: ['leg.L'], clip: 'walk' },
      Silent: { bones: ['leg.R'] },
      Unset: { bones: ['leg.R'], clip: '' },
    }
    const result = await validate({ initialClip: 'nope', layers })

    const malformed = ['Empty', 'Boneless', 'Bare', 'Text', 'Number', 'Null', 'Clip'].map((name) => ({ severity: 'error', code: 'invalid-layer', file: PREFAB, ref: `Animator.layers.${name}` }))
    expect(found(result)).toEqual([...malformed, { severity: 'error', code: 'missing-clip', file: PREFAB, ref: 'Animator.initialClip' }])
    expect(messages(result)[4]).toBe('Animator layer "Number" is malformed: its bones are not a list with at least one bone name. It does not play.')
  })

  it.each([['a list', [{ bones: ['leg.L'] }]], ['a text', 'arms'], ['null', null]])('reports a layers prop that is %s', async (_case, layers) => {
    const result = await validate({ layers })

    expect(found(result)).toEqual([{ severity: 'error', code: 'invalid-layer', file: PREFAB, ref: 'Animator.layers' }])
  })
})

describe('validate_project checks an Animator’s layers against its glbs (issue #460)', () => {
  it('accepts the bones as the glb names them or as three does, and the clip of another file', async () => {
    const layers = { left: { bones: ['leg.L'], clip: 'wave' }, right: { bones: ['legR'], clip: 'walk' } }
    const result = await validate({ animationFiles: [MOVES], layers })

    expect(found(result)).toEqual([])
  })

  it('reports a bone the Model lacks and a clip none of its files has, a blend’s name included', async () => {
    const blends = { Move: { param: 'speed', points: [{ clip: 'walk', at: 0 }] } }
    const layers = { arms: { bones: ['leg.L', 'spine'], clip: 'wave' }, legs: { bones: ['leg.R'], clip: 'Move' }, odd: { bones: ['', 7], clip: 'walk' } }
    const result = await validate({ blends, layers })

    expect(found(result).filter(({ code }) => code !== 'invalid-layer')).toEqual([
      { severity: 'error', code: 'missing-layer-bone', file: PREFAB, ref: 'Animator.layers.arms.bones.1' },
      { severity: 'error', code: 'missing-clip', file: PREFAB, ref: 'Animator.layers.arms.clip' },
      { severity: 'error', code: 'missing-clip', file: PREFAB, ref: 'Animator.layers.legs.clip' },
      { severity: 'error', code: 'missing-layer-bone', file: PREFAB, ref: 'Animator.layers.odd.bones.0' },
    ])
    expect(messages(result).slice(1, 4)).toEqual([
      'Animator layer "arms" names "spine", which is not a bone of its Model.',
      'Animator layer "arms" names missing animation clip "wave".',
      'Animator layer "legs" names missing animation clip "Move" (a blend; a layer plays clips alone).',
    ])
  })

  it('says nothing about the names while the glb cannot be read', async () => {
    const result = await validate({ layers: { arms: { bones: ['spine'], clip: 'wave' } } }, [], 'src/art/gone.glb')

    expect(found(result)).toEqual([])
  })
})

describe('validate_project checks the shape of an additive layer (issue #465)', () => {
  it('lets it leave its bones out, and only it, and reads a reference on it alone', async () => {
    const layers = {
      Whole: { mode: 'additive' },
      Part: { mode: 'additive', bones: ['leg.L'], clip: 'walk', reference: 'idle' },
      Unset: { mode: 'additive', clip: 'walk', reference: '' },
      Replaces: { bones: ['leg.L'], clip: 'walk', reference: 5 },
      Bare: { mode: 'additive', bones: [] },
      Text: { mode: 'additive', bones: 'leg.L' },
      Mode: { mode: 'Additive', bones: ['leg.L'] },
      NoMode: { mode: null, bones: ['leg.L'] },
      Reference: { mode: 'additive', reference: 5 },
    }
    const result = await validate({ layers })

    expect(found(result)).toEqual(['Bare', 'Text', 'Mode', 'NoMode', 'Reference'].map((name) => ({ severity: 'error', code: 'invalid-layer', file: PREFAB, ref: `Animator.layers.${name}` })))
    expect(messages(result).slice(2)).toEqual([
      'Animator layer "Mode" is malformed: its mode is not "additive", the only one there is. It does not play.',
      'Animator layer "NoMode" is malformed: its mode is not "additive", the only one there is. It does not play.',
      'Animator layer "Reference" is malformed: its reference is not the name of a clip. It does not play.',
    ])
  })
})

describe('validate_project checks the names of a layer against its glbs (issue #465)', () => {
  it('reports the reference of an additive one that none of its files has, and not the one of a layer that replaces', async () => {
    const layers = {
      hit: { mode: 'additive', clip: 'wave', reference: 'nope' },
      lean: { mode: 'additive', clip: 'wave', reference: 'idle' },
      arms: { bones: ['leg.L'], clip: 'walk', reference: 'nope' },
    }
    const result = await validate({ animationFiles: [MOVES], layers })

    expect(found(result)).toEqual([{ severity: 'error', code: 'missing-clip', file: PREFAB, ref: 'Animator.layers.hit.reference' }])
    expect(messages(result)).toEqual(['Animator layer "hit" names missing animation clip "nope" as its reference.'])
  })

  it('accepts the glb’s name of a bone that repeats another’s', async () => {
    const result = await validate({ layers: { hand: { bones: ['hand.r'] }, other: { bones: ['hand.l'] } } }, [], TWINS)

    expect(found(result)).toEqual([{ severity: 'error', code: 'missing-layer-bone', file: PREFAB, ref: 'Animator.layers.other.bones.0' }])
  })
})

describe('validate_project checks the layers of a prefab instance (issue #460)', () => {
  it('checks the ones an instance overrides, and not the prefab’s again for an instance that changes nothing of them', async () => {
    const layers = { arms: { bones: ['spine'], clip: 'wave' }, bad: null }
    const result = await validate({}, [{ Animator: { layers } }, { Animator: { fade: 0.3 } }, {}])

    expect(found(result)).toEqual([
      { severity: 'error', code: 'invalid-layer', file: SCENE, ref: 'Animator.layers.bad' },
      { severity: 'error', code: 'missing-layer-bone', file: SCENE, ref: 'Animator.layers.arms.bones.0' },
      { severity: 'error', code: 'missing-clip', file: SCENE, ref: 'Animator.layers.arms.clip' },
    ])
  })
})
