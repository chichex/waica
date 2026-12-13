import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '../../..')
const text = (file: string): Promise<string> => readFile(path.join(root, file), 'utf8')

const ADR = 'docs/adr/0050-a-child-entity-keeps-a-local-transform-that-the-engine-places-in-the-world.md'

/** What ADR 0050 must say: world values, when it resolves, bones, physics, the scene file, destroying, saves and what was left out. */
const ADR_TOPICS = [
  /`entity\.position`.*stay its \*\*world\*\* values/,
  /after every component update/,
  /after the Rapier step/,
  /`handslot\.r`/,
  /`moveSolid`/,
  /ADR 0042/,
  /Rapier owns its pose/,
  /`"parent": "Shuttle-1"`/,
  /destroys its children first/,
  /ADR 0037/,
  /`missing-parent`/,
  /## Considered options/,
  /Left out:/,
]

const MIRROR_ADR = 'docs/adr/0060-a-flipped-2d-parent-mirrors-the-frame-its-children-hang-in-and-a-path-names-a-repeated-bone.md'

/** What ADR 0060 must say: the mirrored frame and what it reaches, the Bone Path, its check and what was left out. */
const MIRROR_ADR_TOPICS = [
  /mirrored frame/,
  /The child's own flip/,
  /Nested children/,
  /`"Squire\/hand\.r"`/,
  /tree order/,
  /`ambiguous-bone`/,
  /## Considered options/,
  /Left out:/,
]

/** The section of a markdown file under `heading`, up to the next heading of its level. */
function sectionOf(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n${heading}\n`)
  const level = heading.slice(0, heading.indexOf(' ') + 1)
  const end = markdown.indexOf(`\n${level}`, start + heading.length + 2)
  return start < 0 ? '' : markdown.slice(start, end < 0 ? undefined : end)
}

describe('the entity parenting docs (issue #299)', () => {
  it('records the decision in ADR 0050: world values, when it resolves, bones, physics, the scene file and what was left out', async () => {
    const adr = await text(ADR)
    expect(adr).toMatch(/^# A child entity keeps a local transform that the engine places in the world/)
    for (const topic of ADR_TOPICS) expect(adr, String(topic)).toMatch(topic)
  })

  it('records the mirror and the Bone Path in ADR 0060 (issue #361)', async () => {
    const adr = await text(MIRROR_ADR)
    expect(adr).toMatch(/^# A flipped 2D parent mirrors the frame its children hang in, and a path names a repeated bone/)
    for (const topic of MIRROR_ADR_TOPICS) expect(adr, String(topic)).toMatch(topic)
  })

  it('defines Child, Local Transform, Bone and Bone Path in the glossary', async () => {
    const glossary = await text('CONTEXT.md')
    for (const term of ['Child', 'Local Transform', 'Bone', 'Bone Path']) {
      expect(glossary, term).toMatch(new RegExp(`\\*\\*${term}\\*\\*:\\n[^\\n]+\\n_Avoid_: [^\\n]+`))
    }
  })

  it('documents parenting in the engine README, its 3D bullet and its migration note', async () => {
    const readme = await text('packages/engine/README.md')
    const section = sectionOf(readme, '## Entity parenting')
    for (const bullet of ['World values stay world', 'When it resolves', 'The scene file', 'Bones', 'Mirroring (2D)', 'Physics', 'Destroying']) {
      expect(section, bullet).toContain(`- **${bullet}.**`)
    }
    expect(sectionOf(readme, '## 3D scenes')).toContain('- **Parenting.**')
    expect(readme).toMatch(/## Migrating to [^\n]*entity parenting[\s\S]*`entity\.attach\(parent, \{ bone, keep \}\)`/)
  })

  it('lists the seven nesting findings in the MCP README', async () => {
    const readme = await text('packages/mcp/README.md')
    const parents = readme.slice(readme.indexOf('- **Parents.**'))
    for (const code of ['missing-parent', 'parent-cycle', 'ambiguous-parent', 'unknown-bone', 'ambiguous-bone', 'bone-without-parent', 'parented-rigid-body']) {
      expect(parents.slice(0, parents.indexOf('\n')), code).toContain(`\`${code}\``)
    }
  })
})

const PREFAB_CHILDREN_ADR = 'docs/adr/0061-a-prefab-holds-its-children-as-a-flat-list-that-every-instance-spawns.md'

/** What ADR 0061 must say: the file, spawning, overrides, the editor, validation and what was left out. */
const PREFAB_CHILDREN_TOPICS = [
  /`children` is a flat list beside `components`/,
  /"bone": "handslot\.r"/,
  /`game\.spawnPrefab\(ref, options\)`/,
  /`game\.find\(name\)` finds a scene's entry before a prefab's child/,
  /`childOverrides` reaches a child by its name/,
  /`prefabInstanceRoot\(entity\)`/,
  /a click on a child selects its instance/,
  /`invalid-prefab-child`/,
  /`duplicate-child-name`/,
  /## Considered options/,
  /Left out: a prefab inside a prefab/,
]

describe('the prefab children docs (issue #362)', () => {
  it('records the decision in ADR 0061, and ADR 0050 points to it', async () => {
    const adr = await text(PREFAB_CHILDREN_ADR)
    expect(adr).toMatch(/^# A prefab holds its children as a flat list that every instance spawns/)
    for (const topic of PREFAB_CHILDREN_TOPICS) expect(adr, String(topic)).toMatch(topic)
    expect(await text(ADR)).toContain('> Extended by [ADR 0061](./0061-')
  })

  it('defines Prefab Child and Child Override in the glossary', async () => {
    const glossary = await text('CONTEXT.md')
    for (const term of ['Prefab Child', 'Child Override']) {
      expect(glossary, term).toMatch(new RegExp(`\\*\\*${term}\\*\\*:\\n[^\\n]+\\n_Avoid_: [^\\n]+`))
    }
  })

  it('documents prefab children in the engine README, with its migration note, and their findings in the MCP README', async () => {
    const readme = await text('packages/engine/README.md')
    const section = sectionOf(readme, '## Prefab children')
    for (const bullet of ['The list', 'Spawning', 'Overrides', 'Destroying']) expect(section, bullet).toContain(`- **${bullet}.**`)
    expect(sectionOf(readme, '## Migrating to 0.33.0: prefab children')).toContain('`SceneEntityJson.childOverrides`')
    const mcp = await text('packages/mcp/README.md')
    const children = mcp.slice(mcp.indexOf('- **Prefab children.**'))
    for (const code of ['invalid-prefab-child', 'duplicate-child-name', 'override-key-not-in-prefab']) {
      expect(children.slice(0, children.indexOf('\n')), code).toContain(`\`${code}\``)
    }
  })
})

const ISOMETRIC_MIRROR_ADR = 'docs/adr/0063-an-isometric-parents-mirror-swaps-where-its-children-stand.md'

/** What ADR 0063 must say: the swap, both directions, the editor, what an author writes, the stock archetypes and what was left out. */
const ISOMETRIC_MIRROR_TOPICS = [
  /\*\*Where it stands swaps; how it turns and draws does not\.\*\*/,
  /`childWorldMatrix\(frame, local, out\)`/,
  /`childLocalMatrix\(frame, world, out\)`/,
  /`swapsChildAxes\(matrix, projection\)`/,
  /\*\*Which frames mirror\.\*\*/,
  /`scale: \[-1, -1, 1\]`/,
  /\*\*The editor\.\*\*/,
  /quarter turn/,
  /"parent": "Hero", "position": \[0\.5, -0\.5\]/,
  /\*\*The stock archetypes\.\*\*/,
  /## Considered options/,
  /Left out:/,
]

describe('the isometric child mirror docs (issue #385)', () => {
  it('records the decision in ADR 0063, and ADR 0060 and ADR 0062 point to it', async () => {
    const adr = await text(ISOMETRIC_MIRROR_ADR)
    expect(adr).toMatch(/^# An isometric parent's mirror swaps where its children stand/)
    for (const topic of ISOMETRIC_MIRROR_TOPICS) expect(adr, String(topic)).toMatch(topic)
    expect(await text(MIRROR_ADR)).toContain('> Extended by [ADR 0063](./0063-')
    const bodies = await text('docs/adr/0062-a-2d-body-mirrors-with-its-entity.md')
    expect(bodies).toContain('> Extended by [ADR 0063](./0063-')
    expect(bodies).not.toContain('which still negates the logical x axis')
  })

  it('says how a Child stands in an isometric scene, in the glossary and the engine README', async () => {
    const glossary = await text('CONTEXT.md')
    expect(glossary.slice(glossary.indexOf('**Child**:')).split('\n')[1]).toContain('In an isometric scene it stands across its Parent along the screen')
    const mirroring = sectionOf(await text('packages/engine/README.md'), '## Entity parenting').split('\n').find((line) => line.startsWith('- **Mirroring (2D).**')) ?? ''
    expect(mirroring).toContain('ADR 0063')
    expect(mirroring).toContain('`[0.5, -0.5]`')
  })
})
