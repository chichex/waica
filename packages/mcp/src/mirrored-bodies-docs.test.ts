import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '../../..')
const text = (file: string): Promise<string> => readFile(path.join(root, file), 'utf8')

const ADR = 'docs/adr/0062-a-2d-body-mirrors-with-its-entity.md'
const PARENT_MIRROR_ADR = 'docs/adr/0060-a-flipped-2d-parent-mirrors-the-frame-its-children-hang-in-and-a-path-names-a-repeated-bone.md'

/** What ADR 0062 must say: what mirrored means, what mirrors, turning, the editor, the stock archetypes and what was left out. */
const ADR_TOPICS = [
  /\*\*What "mirrored" means\.\*\*/,
  /`isMirrored\(entity\)`/,
  /`\[x, y\]` as `\[-x, y\]`/,
  /`\[x, y\]` as `\[y, x\]`/,
  /`mirroredLayout\(layout, projection\)`/,
  /\*\*A Tilemap's Solids\*\*/,
  /`collisionBody\(component\)`/,
  /"offsetX": 0\.3/,
  /"scale": \[-1, 1, 1\]/,
  /\*\*A turn is not a move\.\*\*/,
  /`moveSolid`/,
  /\*\*The editor\*\*/,
  /\*\*The stock archetypes\.\*\*/,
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

describe('the mirrored bodies docs (issue #378)', () => {
  it('records the decision in ADR 0062, and ADR 0060 points to it', async () => {
    const adr = await text(ADR)
    expect(adr).toMatch(/^# A 2D body's offset and polygon mirror with its entity/)
    for (const topic of ADR_TOPICS) expect(adr, String(topic)).toMatch(topic)
    const parentMirror = await text(PARENT_MIRROR_ADR)
    expect(parentMirror).toContain('> Extended by [ADR 0062](./0062-')
    expect(parentMirror).not.toContain('a child whose box should mirror keeps it centered')
  })

  it('defines Mirror in the glossary, and Hitbox and Solid turn with it', async () => {
    const glossary = await text('CONTEXT.md')
    expect(glossary).toMatch(/\*\*Mirror\*\*:\n[^\n]+\n_Avoid_: [^\n]+/)
    for (const term of ['Hitbox', 'Solid']) {
      expect(glossary.slice(glossary.indexOf(`**${term}**:`)).split('\n')[1], term).toContain("turn with its entity's **Mirror**")
    }
  })

  it('documents mirrored bodies in the engine README, its migration note and the parenting bullet', async () => {
    const readme = await text('packages/engine/README.md')
    const section = sectionOf(readme, '## Mirrored bodies (2D)')
    for (const bullet of ['An isometric scene', "A Tilemap's Solids", 'A turn is not a move', 'The editor']) {
      expect(section, bullet).toContain(`- **${bullet}.**`)
    }
    expect(section).toContain('`isMirrored(entity)`')
    expect(section).toContain('`[x, y]` as `[y, x]`')
    const migration = sectionOf(readme, '## Migrating to 0.33.0: mirrored bodies')
    expect(migration).toContain('`isMirrored(entity)`, `collisionBody(component)`, `bodyLayout(component)`, `mirroredLayout(layout, projection)`, `BodyComponent` and `BodyLayout`')
    expect(migration).toContain('isometric orc')
    const mirroring = sectionOf(readme, '## Entity parenting').split('\n').find((line) => line.startsWith('- **Mirroring (2D).**')) ?? ''
    expect(mirroring).toContain('ADR 0062')
    expect(mirroring).not.toContain("center a child's box on its origin")
  })
})
