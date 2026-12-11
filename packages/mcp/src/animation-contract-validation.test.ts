import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createProject } from './create-project.js'
import { cleanup, tempDir } from './test-helpers.js'
import { validateProject, type ValidationFinding } from './validation.js'

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

type Archetype = 'platformer' | 'topdown' | 'isometric' | 'third-person'

async function demo(archetype: Archetype): Promise<string> {
  const parent = await tempDir()
  roots.push(parent)
  const project = path.join(parent, `${archetype}-demo`)
  await createProject(project, 'demo', archetype)
  return project
}

interface PrefabFile {
  components: Array<{ type: string; props?: Record<string, unknown> }>
}

/** A character prefab's file in `project`, by its ref. */
const characterFile = (project: string, prefab: string): string => path.join(project, 'src', `${prefab}.character.json`)

/** Rewrites a prefab file through `change`, which edits the props of its `type` component. */
async function editComponent(file: string, type: string, change: (props: Record<string, unknown>) => void): Promise<void> {
  const json = JSON.parse(await readFile(file, 'utf8')) as PrefabFile
  const component = json.components.find((candidate) => candidate.type === type)
  if (!component?.props) throw new Error(`${file} has no ${type} props`)
  change(component.props)
  await writeFile(file, JSON.stringify(json, null, 2))
}

/** Drops the named clips from a character's AnimatedSprite. */
async function dropSpriteClips(project: string, prefab: string, clips: readonly string[]): Promise<void> {
  await editComponent(characterFile(project, prefab), 'AnimatedSprite', (props) => {
    const sheet = props.clips as Record<string, unknown>
    for (const clip of clips) delete sheet[clip]
  })
}

/** `glb` without the animations `drop` names: its JSON chunk rewritten, its binary chunk kept. */
function withoutAnimations(glb: Uint8Array, drop: readonly string[]): Uint8Array {
  const jsonLength = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true)
  const document = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as { animations?: Array<{ name?: string }> }
  document.animations = (document.animations ?? []).filter((animation) => !drop.includes(animation.name ?? ''))
  const json = new TextEncoder().encode(JSON.stringify(document))
  const padded = new Uint8Array(Math.ceil(json.length / 4) * 4).fill(0x20)
  padded.set(json)
  const binary = glb.subarray(20 + jsonLength)
  const out = new Uint8Array(20 + padded.length + binary.length)
  const view = new DataView(out.buffer)
  out.set(glb.subarray(0, 12))
  view.setUint32(8, out.length, true)
  view.setUint32(12, padded.length, true)
  view.setUint32(16, 0x4e4f534a, true)
  out.set(padded, 20)
  out.set(binary, 20 + padded.length)
  return out
}

const ANIMATION_CODES = new Set(['missing-clip', 'missing-direction'])

/** The animation findings, without the file (every one here is about the edited prefab). */
function animationFindings(findings: readonly ValidationFinding[]): Array<Omit<ValidationFinding, 'file'>> {
  return findings.filter((finding) => ANIMATION_CODES.has(finding.code)).map(({ severity, code, message, ref }) => ({ severity, code, message, ref }))
}

// Scoped to the animation codes: the top-down and isometric demos carry
// unrelated findings (an unbound "attack" action, the undeclared npcLine
// stat, a villager state without code) that are not this check's business.
it.each(['platformer', 'topdown', 'isometric', 'third-person'] as const)('validates the untouched %s demo without an animation finding (issue #202)', async (archetype) => {
  const { findings, ok } = await validateProject(await demo(archetype))

  expect(animationFindings(findings)).toEqual([])
  expect(ok).toBe(true)
})

it('reports each top-down clip a sheet lacks, by the facing it leaves (issue #202)', async () => {
  const project = await demo('topdown')
  // walk-n goes: walking north plays the idle. idle-e goes: east and west (mirrored from it) play nothing, and so do the poses that fall back to idle.
  await dropSpriteClips(project, 'characters/player', ['walk-n', 'idle-e'])

  const { findings } = await validateProject(project)

  expect(animationFindings(findings)).toEqual([
    { severity: 'warning', code: 'missing-direction', ref: 'characters/player', message: 'State "idle" has no "idle-e" clip, so nothing plays facing e and w.' },
    { severity: 'warning', code: 'missing-direction', ref: 'characters/player', message: 'State "walk" has no "walk-n" clip, so facing n plays "idle-n".' },
    { severity: 'warning', code: 'missing-clip', ref: 'characters/player', message: 'State "attack" uses missing animation clip "attack".' },
    { severity: 'warning', code: 'missing-clip', ref: 'characters/player', message: 'State "hurt" uses missing animation clip "hurt".' },
    { severity: 'error', code: 'missing-clip', ref: 'StateMachine.states.dead.clip', message: 'State "dead" uses missing animation clip "death".' },
  ])
})

it('reports each isometric clip a sheet lacks, with the facings mirrored from it (issue #202)', async () => {
  const project = await demo('isometric')
  await dropSpriteClips(project, 'characters/player', ['walk-ne', 'attack-s'])

  const { findings } = await validateProject(project)

  expect(animationFindings(findings)).toEqual([
    { severity: 'warning', code: 'missing-direction', ref: 'characters/player', message: 'State "walk" has no "walk-ne" clip, so facing ne plays "idle-ne" and nw plays "idle-ne" mirrored.' },
    { severity: 'warning', code: 'missing-direction', ref: 'characters/player', message: 'State "attack" has no "attack-s" clip, so facing s plays "idle-s".' },
  ])
})

it('makes a gap where nothing plays an error when the state writes its clip out (issue #202)', async () => {
  const project = await demo('isometric')
  await editComponent(characterFile(project, 'characters/player'), 'AnimatedSprite', (props) => {
    const clips = props.clips as Record<string, unknown>
    // ne loses walk and idle, so nothing plays there; nw gets its own idle, which stands in for walk.
    clips['idle-nw'] = clips['idle-ne']
    delete clips['walk-ne']
    delete clips['idle-ne']
  })
  await editComponent(characterFile(project, 'characters/player'), 'StateMachine', (props) => {
    const states = props.states as Record<string, Record<string, unknown>>
    states.walk = { ...states.walk, clip: 'walk' }
  })

  const { findings } = await validateProject(project)

  expect(animationFindings(findings).filter(({ code }) => code === 'missing-direction')).toEqual([
    { severity: 'warning', code: 'missing-direction', ref: 'characters/player', message: 'State "idle" has no "idle-ne" clip, so nothing plays facing ne.' },
    { severity: 'error', code: 'missing-direction', ref: 'StateMachine.states.walk.clip', message: 'State "walk" has no "walk-ne" clip, so facing ne plays nothing and nw plays "idle-nw".' },
  ])
})

it('reports a platformer clip a sheet lacks by its literal name (issue #202)', async () => {
  const project = await demo('platformer')
  await dropSpriteClips(project, 'characters/player', ['run'])

  const { findings } = await validateProject(project)

  expect(animationFindings(findings)).toEqual([
    { severity: 'warning', code: 'missing-clip', ref: 'characters/player', message: 'State "run" uses missing animation clip "run".' },
  ])
})

it('reports each third-person clip a glb lacks that the Knight names (issue #202)', async () => {
  const project = await demo('third-person')
  const knight = path.join(project, 'src/art/knight.glb')
  await writeFile(knight, withoutAnimations(new Uint8Array(await readFile(knight)), ['Dodge_Forward', 'Jump_Idle']))

  const { findings } = await validateProject(project)

  expect(animationFindings(findings)).toEqual([
    { severity: 'error', code: 'missing-clip', ref: 'Animator.clips.Dodge_Forward', message: 'Animator clips override names missing animation clip "Dodge_Forward".' },
    { severity: 'error', code: 'missing-clip', ref: 'StateMachine.states.fall.clip', message: 'State "fall" uses missing animation clip "Jump_Idle".' },
    { severity: 'error', code: 'missing-clip', ref: 'StateMachine.states.roll.clip', message: 'State "roll" uses missing animation clip "Dodge_Forward".' },
  ])
})

it("checks the clips of the archetype's own waica: model, read from its package (issue #202)", async () => {
  const project = await demo('third-person')
  await editComponent(characterFile(project, 'characters/player'), 'Model', (props) => {
    props.src = 'waica:tp-knight'
  })
  await editComponent(characterFile(project, 'characters/player'), 'StateMachine', (props) => {
    const states = props.states as Record<string, Record<string, unknown>>
    states.roll = { ...states.roll, clip: 'Cartwheel' }
  })

  const { findings } = await validateProject(project)

  expect(animationFindings(findings)).toEqual([
    { severity: 'error', code: 'missing-clip', ref: 'StateMachine.states.roll.clip', message: 'State "roll" uses missing animation clip "Cartwheel".' },
  ])
})
