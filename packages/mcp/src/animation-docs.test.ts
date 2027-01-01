import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '../../..')
const text = (file: string): Promise<string> => readFile(path.join(root, file), 'utf8')

/** One `**Term**:` entry of the glossary, in the form physics-docs.test.ts pins. */
const glossaryEntry = (term: string): RegExp => new RegExp(`\\*\\*${term}\\*\\*:\\n[^\\n]+\\n_Avoid_: [^\\n]+`)

describe('the 3D animation docs, layer 1 (issue #166 CA-4)', () => {
  it('documents clip:end beside the other triggers and the Clip Target in the engine README', async () => {
    const readme = await text('packages/engine/README.md')
    const start = readme.indexOf('## State machines')
    expect(start, 'a ## State machines section').toBeGreaterThan(0)
    const section = readme.slice(start, readme.indexOf('\n## ', start + 1))

    for (const trigger of ['`input:<action>`', '`timer:<seconds>`', '`signal:<name>`', '`clip:end`']) {
      expect(section, trigger).toContain(trigger)
    }
    expect(section).toMatch(/Clip Target/)
    expect(section).toMatch(/`AnimatedSprite`[^\n]*`Animator`|`Animator`[^\n]*`AnimatedSprite`/)
    expect(section).toMatch(/first sibling/)
  })

  it('defines Clip Target in the glossary', async () => {
    const glossary = await text('CONTEXT.md')

    expect(glossary).toMatch(glossaryEntry('Clip Target'))
  })
})

/** One bullet of the README's 3D scenes section, by its bold lead. */
async function bulletOf(name: string): Promise<string> {
  const readme = await text('packages/engine/README.md')
  const scenes = readme.slice(readme.indexOf('## 3D scenes'))
  const start = scenes.indexOf(`- **${name}.**`)
  expect(start, `a ${name} bullet`).toBeGreaterThan(0)
  return scenes.slice(start, scenes.indexOf('\n', start))
}

describe('the 3D animation docs, layer 2 (issue #166 CA-12)', () => {
  it('records the decision in ADR 0029: the Clip Target, the step clock, the fade, the overrides and what stays out', async () => {
    const adr = await text('docs/adr/0029-models-animate-through-an-animator-the-simulation-steps.md')

    expect(adr).toMatch(/^# Models animate through an Animator the simulation steps/)
    for (const topic of [/Clip Target/, /Simulation Step/, /`fade`/, /`clips`/, /`clip:end`/, /`AnimationMixer`/, /root motion/, /blend/, /retargeting/, /2D/]) {
      expect(adr, String(topic)).toMatch(topic)
    }
  })

  it('defines Animator in the glossary and updates Model and Assets Ready', async () => {
    const glossary = await text('CONTEXT.md')

    expect(glossary).toMatch(glossaryEntry('Animator'))
    expect(glossary).toMatch(/\*\*Model\*\*:\n[^\n]*Animator/)
    expect(glossary).toMatch(/\*\*Assets Ready\*\*:\n[^\n]*(model|glTF)/)
  })

  it('documents the Animator in the engine README and stops saying the clips are not played', async () => {
    const animator = await bulletOf('Animator')
    for (const topic of [/`initialClip`/, /`fade`/, /`clips`/, /loop/, /speed/, /before the (model|file|glTF) (loads|settles|has loaded)/, /`clip:end`/, /2D scene/, /animator-without-model/, /missing-clip/]) {
      expect(animator, String(topic)).toMatch(topic)
    }
    expect(await bulletOf('Model')).not.toMatch(/not played/)
    expect(await bulletOf('Model')).toMatch(/Animator/)
  })
})

describe('the 3D animation docs, layer 3 (issue #166 CA-16)', () => {
  it('documents turnSpeed, turnYawToward and the character role with its signals in the engine README (the package has no README of its own)', async () => {
    const character = await bulletOf('Character')
    for (const topic of [/`turnSpeed`/, /540/, /`turnYawToward[`(]/, /`character`/, /`CHARACTER_ROLE`/, /`CHARACTER_STATE_GRAPH`/, /`move`/, /`stop`/, /`rise`/, /`fall`/, /`land`/, /`Animator`/]) {
      expect(character, String(topic)).toMatch(topic)
    }
    expect(await bulletOf('RigidBody')).toMatch(/invalid-character-motor-param/)
  })

  it('says in the glossary that the Character Motor turns the model toward its walk, and that 3D facing is the yaw', async () => {
    const glossary = await text('CONTEXT.md')

    expect(glossary).toMatch(/\*\*Character Motor\*\*:\n[^\n]*turns[^\n]*(toward|to face)/)
    expect(glossary).toMatch(/\*\*Facing\*\*:\n[^\n]*3D[^\n]*yaw/)
  })
})

describe('the 3D animation release docs, layer 4 (issue #166 CA-20)', () => {
  it('carries a migration note for the next minor: the Clip Target seam, TriggerEnv.clipFinished, play restarting a finished clip and a motor that turns', async () => {
    const readme = await text('packages/engine/README.md')

    // Anchored on the note's subject, not on the version placeholder the release renames.
    const start = readme.search(/## Migrating to [^\n]*3D animation/)
    expect(start, 'the migration heading').toBeGreaterThan(0)
    const note = readme.slice(start, readme.indexOf('\n## ', start + 1))
    for (const topic of [/Clip Target/, /`isClipTarget`/, /`AnimatedSprite`/, /`TriggerEnv(\.clipFinished)?`[^\n]*clipFinished/, /`play\(`?[^\n]*(restart|replay)/, /`turnSpeed`/, /`clip:end`/]) {
      expect(note, String(topic)).toMatch(topic)
    }
  })
})

describe('the docs of clips made for another skeleton (issue #449)', () => {
  it('explains the bone map in ADR 0029, with why three’s own retargeting is not used, and stops leaving retargeting out', async () => {
    const adr = await text('docs/adr/0029-models-animate-through-an-animator-the-simulation-steps.md')

    expect(adr).toMatch(/retargeting has shipped/)
    const section = adr.slice(adr.indexOf('## Clips made for another skeleton'))
    for (const topic of [/bone map/, /`boneMaps`/, /`src\/game\.json`/, /`SkeletonUtils\.retargetClip`/, /even intervals/, /hips' heights/]) {
      expect(section, String(topic)).toMatch(topic)
    }
    expect(await text('DESIGN.md')).not.toMatch(/#206 retargeting/)
  })

  it('defines Bone Map in the glossary and says the Animator plays through it', async () => {
    const glossary = await text('CONTEXT.md')

    expect(glossary).toMatch(glossaryEntry('Bone Map'))
    expect(glossary).toMatch(/\*\*Animator\*\*:\n[^\n]*\*\*Bone Map\*\*/)
  })

  it('documents the entry and the map in the README’s Animator bullet, and what a project adds in the migration note', async () => {
    const animator = await bulletOf('Animator')
    for (const topic of [/`\{ file, boneMap \}`/, /`boneMaps` of `src\/game\.json`/, /`SceneRegistry\.boneMaps`/, /holds its pose while the files load/]) {
      expect(animator, String(topic)).toMatch(topic)
    }
    const readme = await text('packages/engine/README.md')
    const start = readme.indexOf('## Migrating to 0.35.0: clips made for another skeleton')
    expect(start, 'the migration heading').toBeGreaterThan(0)
    const note = readme.slice(start, readme.indexOf('\n## ', start + 1))
    for (const topic of [/`boneMaps: settings\.boneMaps,`/, /`src\/main\.ts`/, /"hips"/, /empty `bones`/, /MappedAnimationFile/, /`clipsPending`/]) {
      expect(note, String(topic)).toMatch(topic)
    }
  })
})

describe('the docs of the name an entry gives a clip (issue #558)', () => {
  const file = '0092-an-animation-file-entry-can-name-its-clip.md'

  it('records the decision in ADR 0092, and ADR 0029 cites it', async () => {
    const adr = await text(`docs/adr/${file}`)

    expect(adr).toMatch(/^# An animation file entry can name its clip/)
    for (const topic of [/`\{ file, as \}`/, /exactly one clip/, /shared clip is never changed/, /`animation-clip-name-ignored`/]) {
      expect(adr, String(topic)).toMatch(topic)
    }
    expect(await text('docs/adr/0029-models-animate-through-an-animator-the-simulation-steps.md')).toContain(`[ADR 0092](./${file})`)
  })

  it('documents `as` in the README’s 0.40.0 note and Animator bullet, and the finding in the MCP’s', async () => {
    const readme = await text('packages/engine/README.md')
    const start = readme.indexOf('## New in 0.40.0')
    expect(start, 'the 0.40.0 heading').toBeGreaterThan(0)
    const note = readme.slice(start, readme.indexOf('\n## ', start + 1))
    for (const topic of [/"as": "trot"/, /exactly one clip/, /`animationClipNames\(names, as\)`/, /`boneMap` is now optional/]) {
      expect(note, String(topic)).toMatch(topic)
    }
    expect(await bulletOf('Animator')).toMatch(/`\{ file, as \}`/)
    expect(await text('packages/mcp/README.md')).toMatch(/`animation-clip-name-ignored`/)
  })
})

describe('the docs of the second a game chooses (issue #562)', () => {
  const file = '0094-a-game-chooses-the-second-a-clip-shows.md'

  it('records the decision in ADR 0094, ADR 0029 cites it and the glossary says the Animator does it', async () => {
    const adr = await text(`docs/adr/${file}`)

    expect(adr).toMatch(/^# A game chooses the second a clip shows/)
    for (const topic of [/`setClipTime\(second\)`/, /`play\(name, \{ at \}\)`/, /never finishes/, /root motion/i, /pending/, /blend/]) {
      expect(adr, String(topic)).toMatch(topic)
    }
    expect(await text('docs/adr/0029-models-animate-through-an-animator-the-simulation-steps.md')).toContain(`[ADR 0094](./${file})`)
    expect(await text('CONTEXT.md')).toMatch(/\*\*Animator\*\*:\n[^\n]*choose the second/)
  })

  it('documents it in the README’s 0.40.0 note, with the axe, and in the Animator bullet', async () => {
    const readme = await text('packages/engine/README.md')
    const start = readme.indexOf('## New in 0.40.0')
    const note = readme.slice(start, readme.indexOf('\n## ', start + 1))
    for (const topic of [/`setClipTime\(second\)`/, /`play\(name, \{ at \}\)`/, /`clipDuration\(name\)`/, /An axe/, /From walk to run/, /feet follow/]) {
      expect(note, String(topic)).toMatch(topic)
    }
    for (const topic of [/`setClipTime\(second\)`/, /`play\(name, \{ at \}\)`/]) {
      expect(await bulletOf('Animator'), String(topic)).toMatch(topic)
    }
  })
})

describe('the docs of the turn a game gives a bone (issue #566)', () => {
  const file = '0095-a-game-turns-a-bone-over-the-clips.md'

  it('records the decision in ADR 0095, ADR 0029 cites it and the glossary says the Animator does it', async () => {
    const adr = await text(`docs/adr/${file}`)

    expect(adr).toMatch(/^# A game turns a bone over the clips/)
    for (const topic of [/`animator\.setBoneTurn\(bone, \[x, y, z\]\)`/, /radians/, /From the parent to the child/, /ragdoll/, /root motion/, /scale/, /`inspect_runtime`/]) {
      expect(adr, String(topic)).toMatch(topic)
    }
    expect(await text('docs/adr/0029-models-animate-through-an-animator-the-simulation-steps.md')).toContain(`[ADR 0095](./${file})`)
    expect(await text('CONTEXT.md')).toMatch(/\*\*Animator\*\*:\n[^\n]*turn a bone/)
  })

  it('documents it in the README’s 0.40.0 note, with the head that looks, and in the Animator bullet', async () => {
    const readme = await text('packages/engine/README.md')
    const start = readme.indexOf('## New in 0.40.0: turn a bone over the clip')
    expect(start, 'the heading of the note').toBeGreaterThan(0)
    const note = readme.slice(start, readme.indexOf('\n## ', start + 1))
    for (const topic of [/`animator\.setBoneTurn\(bone, \[x, y, z\]\)`/, /radians/, /class LooksAtPlayer/, /Math\.atan2/, /setBoneTurn\('Head'/]) {
      expect(note, String(topic)).toMatch(topic)
    }
    expect(await bulletOf('Animator')).toMatch(/`setBoneTurn\(bone, \[x, y, z\]\)`/)
  })
})

describe('the docs of a clip played in place (issue #564)', () => {
  it('says in the README’s 0.40.0 note and Animator bullet when to use `inPlace` over `rootMotion`, and names its findings in the MCP’s', async () => {
    const readme = await text('packages/engine/README.md')
    const start = readme.indexOf('## New in 0.40.0')
    const note = readme.slice(start, readme.indexOf('\n## ', start + 1))
    for (const topic of [/`inPlace`[^\n]*`rootMotion`/, /game decides how the entity moves/, /height stays in the pose/, /`in-place-ignored`/, /armature exported with Z up/]) {
      expect(note, String(topic)).toMatch(topic)
    }
    expect(await bulletOf('Animator')).toMatch(/`clips\.<name>\.inPlace: true`[^\n]*game moves by itself/)
    const checks = await text('packages/mcp/README.md')
    for (const code of ['invalid-in-place', 'in-place-ignored', 'in-place-without-skeleton', 'in-place-without-root-track']) {
      expect(checks, code).toContain(`\`${code}\``)
    }
  })
})

describe('the docs of the Animator’s layers (issue #460)', () => {
  it('records the decision in ADR 0068, with the overlap, the root motion and the room for additive layers, and ADR 0033 cites it', async () => {
    const file = '0068-an-animator-plays-clips-on-layers-over-the-base.md'
    const adr = await text(`docs/adr/${file}`)

    expect(adr).toMatch(/^# An Animator plays clips on layers over the base/)
    for (const topic of [/`playLayer\(layer, clip\)`/, /`stopLayer\(layer\)`/, /`layerFinished\(layer\)`/, /even while that one is silent/, /Root motion comes from the base/, /Room for additive layers/, /ADR 0033/]) {
      expect(adr, String(topic)).toMatch(topic)
    }
    expect(await text('docs/adr/0033-the-animator-mixes-clips-with-its-own-fades-and-1d-blends.md')).toContain(`[ADR 0068](./${file})`)
  })

  it('defines Animator Layer in the glossary, apart from Collision Layer, and says the Animator has them', async () => {
    const glossary = await text('CONTEXT.md')

    expect(glossary).toMatch(glossaryEntry('Animator Layer'))
    expect(glossary).toMatch(/\*\*Animator Layer\*\*:\n[^\n]*\*\*Collision Layer\*\*/)
    expect(glossary).toMatch(/\*\*Animator\*\*:\n[^\n]*\*\*Animator Layer\*\*/)
  })

  it('documents them in the README’s Animator bullet and in the 0.36.0 note', async () => {
    const readme = await text('packages/engine/README.md')
    const start = readme.indexOf('## Migrating to 0.36.0: clips on part of the body')
    expect(start, 'the migration heading').toBeGreaterThan(0)
    const note = readme.slice(start, readme.indexOf('\n## ', start + 1))
    for (const topic of [/`layers`/, /`playLayer\(layer, clip\)`/, /`stopLayer\(layer\)`/, /`layerFinished\(layer\)`/, /invalid-layer/, /missing-layer-bone/]) {
      expect(await bulletOf('Animator'), String(topic)).toMatch(topic)
      expect(note, String(topic)).toMatch(topic)
    }
    expect(note).toMatch(/`authoringDefaults`[^\n]*`layers: \{\}`/)
    expect(await bulletOf('Animator')).toMatch(/even while that one is silent/)
  })
})

describe('the docs of the additive layers (issue #465)', () => {
  const file = '0073-an-additive-layer-adds-its-clip-over-the-pose-below.md'

  it('records the decision in ADR 0073, with the reference, the weight, the order and what #461 left open, and ADR 0068 cites it', async () => {
    const adr = await text(`docs/adr/${file}`)

    expect(adr).toMatch(/^# An additive layer adds its clip over the pose below/)
    for (const topic of [/`setLayerWeight\(layer, weight\)`/, /`reference`/, /makeClipAdditive`/, /order of declaration/, /bit for bit/, /Root motion comes from the base/, /#461/, /ADR 0060/]) {
      expect(adr, String(topic)).toMatch(topic)
    }
    const layers = await text('docs/adr/0068-an-animator-plays-clips-on-layers-over-the-base.md')
    expect(layers).toContain(`[ADR 0073](./${file})`)
    expect(layers).not.toMatch(/plays a layer's one-shot again/)
  })

  it('says in the glossary that an Animator Layer can add its clip, and that the Animator does', async () => {
    const glossary = await text('CONTEXT.md')

    expect(glossary).toMatch(/\*\*Animator Layer\*\*:\n[^\n]*additive/)
    expect(glossary).toMatch(/\*\*Animator\*\*:\n[^\n]*add one to the pose below/)
  })

  it('documents the mode, the reference and the weight in the README’s Animator bullet, the 0.36.0 note and the MCP’s checks', async () => {
    const readme = await text('packages/engine/README.md')
    const start = readme.indexOf('## Migrating to 0.36.0: clips on part of the body')
    const note = readme.slice(start, readme.indexOf('\n## ', start + 1))
    for (const topic of [/additive/, /`reference`/, /`setLayerWeight\(layer, weight\)`/, /ADR 0073/]) {
      expect(await bulletOf('Animator'), String(topic)).toMatch(topic)
      expect(note, String(topic)).toMatch(topic)
    }
    expect(await text('packages/mcp/README.md')).toMatch(/`invalid-layer`[^\n]*ADR 0073[^\n]*`reference`/)
  })
})

describe('the animation mixing docs (issue #205 CA-11)', () => {
  it('records the decision in ADR 0033: blends, setParam, the per-clip fade, fading from the current weight, the shared phase and weights', async () => {
    const adr = await text('docs/adr/0033-the-animator-mixes-clips-with-its-own-fades-and-1d-blends.md')

    expect(adr).toMatch(/^# The Animator mixes clips with its own fades and 1D blends/)
    for (const topic of [/`blends`/, /`setParam`/, /`clips\[name\]\.fade`/, /current weight/, /phase/, /`weights`/, /ADR 0029/]) {
      expect(adr, String(topic)).toMatch(topic)
    }
  })

  it('defines Blend in the glossary and says the Animator blends', async () => {
    const glossary = await text('CONTEXT.md')

    expect(glossary).toMatch(glossaryEntry('Blend'))
    expect(glossary).toMatch(/\*\*Animator\*\*:\n[^\n]*per-clip fade[^\n]*\*\*Blend\*\*/)
  })

  it('documents blends, setParam, the per-clip fade and weights in the README’s Animator bullet, still one line', async () => {
    const animator = await bulletOf('Animator')
    for (const topic of [/`blends`/, /`setParam\(/, /`clips\.<name>\.fade`/, /`weights`/, /`params`/, /current weight/]) {
      expect(animator, String(topic)).toMatch(topic)
    }
    const readme = await text('packages/engine/README.md')
    const after = readme.slice(readme.indexOf(animator) + animator.length + 1)
    expect(after.startsWith('- **'), 'the next line is the next bullet').toBe(true)
  })

  it('carries a migration note for animation blending: the fade from the current weight, the continuing re-entry, blends, setParam and the snapshot', async () => {
    const readme = await text('packages/engine/README.md')

    const start = readme.search(/## Migrating to [^\n]*animation blending/)
    expect(start, 'the migration heading').toBeGreaterThan(0)
    const note = readme.slice(start, readme.indexOf('\n## ', start + 1))
    for (const topic of [/`clips\.<name>\.fade`/, /current weight/, /continues/, /`blends`/, /`setParam\(/, /`weights`/, /`params`/, /`authoringDefaults`/]) {
      expect(note, String(topic)).toMatch(topic)
    }
  })
})
