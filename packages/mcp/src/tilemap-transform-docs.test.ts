import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(import.meta.dirname, '../../..')
const text = (file: string): Promise<string> => readFile(path.join(root, file), 'utf8')

const ADR = 'docs/adr/0064-a-tilemap-ignores-its-entitys-scale-and-rotation-when-drawing-as-well.md'

/** The section of a markdown file under `heading`, up to the next heading of its level. */
function sectionOf(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n${heading}\n`)
  const level = heading.slice(0, heading.indexOf(' ') + 1)
  const end = markdown.indexOf(`\n${level}`, start + heading.length + 2)
  return start < 0 ? '' : markdown.slice(start, end < 0 ? undefined : end)
}

describe('the docs of a Tilemap that ignores its entity\'s scale and rotation (issue #386)', () => {
  it('records the decision in ADR 0064, and ADR 0062 points to it', async () => {
    const adr = await text(ADR)
    expect(adr).toMatch(/^# A Tilemap ignores its entity's scale and rotation, when drawing as well/)
    for (const topic of ['**The grid is the one truth**', '**How it draws.**', '**Grid Frame**', '**Validation.**', '`tilemap-transform-ignored`', '**The editor**', '**The stock archetypes.**', '"cellSize": 2', '## Considered options', 'Left out:']) {
      expect(adr, topic).toContain(topic)
    }
    const mirrored = await text('docs/adr/0062-a-2d-body-mirrors-with-its-entity.md')
    expect(mirrored).toContain('> Extended by [ADR 0064](./0064-')
    expect(mirrored).not.toContain('which draws mirrored but collides and answers cell queries on its unmirrored grid')
  })

  it('says in the glossary that a Tilemap\'s grid is the one truth', async () => {
    const glossary = await text('CONTEXT.md')
    const tilemap = glossary.slice(glossary.indexOf('**Tilemap**:')).split('\n')[1] ?? ''
    expect(tilemap).toContain("it ignores its entity's scale and rotation")
  })

  it('has a migration note in the engine README and the finding in the MCP README', async () => {
    const readme = await text('packages/engine/README.md')
    const migration = sectionOf(readme, "## Migrating to 0.33.0: a Tilemap ignores its entity's scale and rotation")
    for (const point of ['`cellSize: 2`', '`tilemap-transform-ignored`', '`node.children[0].children[0]`', 'no stock scene changes']) {
      expect(migration, point).toContain(point)
    }
    expect(readme).not.toContain('which stays `node.children[0]`')
    const mcp = await text('packages/mcp/README.md')
    expect(mcp).toContain('the warning `tilemap-transform-ignored`')
  })
})
