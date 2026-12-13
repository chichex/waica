import { describe, expect, it } from 'vitest'
import twinHands from '../fixtures/twin-hands.gltf?raw'
import { gltfSceneNodes, parseGltfDocument, type GltfNode } from './assets/glb-document.js'
import { boneMatches } from './bone-path.js'
import { defined } from './test-support.js'

// Issue #361, ADR 0060: a bone path names a node by its own name after the
// names of nodes it hangs under. The fixture holds `Knight/hand.r` and
// `Squire/arm/hand.r`.

const TWINS = gltfSceneNodes(defined(parseGltfDocument(twinHands)))
const nameOf = (node: GltfNode): string => node.name

/** Each node `bone` names, by its own name and its parent's. */
function matches(bone: string, roots: readonly GltfNode[] = TWINS): string[] {
  const parents = new Map<GltfNode, string>()
  const walk = (node: GltfNode): void => {
    for (const child of node.children) {
      parents.set(child, node.name)
      walk(child)
    }
  }
  roots.forEach(walk)
  return [...boneMatches(roots, bone, nameOf)].map((node) => `${parents.get(node) ?? '(root)'} > ${node.name}`)
}

describe('boneMatches', () => {
  it('names every node of a name, in tree order: a node before its children, children in order', () => {
    expect(matches('hand.r')).toEqual(['Knight > hand.r', 'arm > hand.r'])
  })

  it('names a node under the nodes a path names before it, at any depth', () => {
    expect(matches('Squire/hand.r')).toEqual(['arm > hand.r'])
    expect(matches('Squire/arm/hand.r')).toEqual(['arm > hand.r'])
    expect(matches('Knight/hand.r')).toEqual(['Knight > hand.r'])
    expect(matches('arm/Squire/hand.r')).toEqual([])
    expect(matches('Knight/arm/hand.r')).toEqual([])
  })

  it('compares names as three keeps them, and drops empty names from a path', () => {
    expect(matches('handr')).toEqual(['Knight > hand.r', 'arm > hand.r'])
    expect(matches('/Squire//hand.r/')).toEqual(['arm > hand.r'])
    expect(matches('')).toEqual([])
    expect(matches('/')).toEqual([])
  })

  it('drops a name three keeps as nothing, so it never stands for an unnamed node', () => {
    const unnamed: GltfNode[] = [{ name: '', children: [{ name: 'hand.r', children: [] }] }]
    expect(matches('.', unnamed)).toEqual([])
    expect(matches('[]/:', unnamed)).toEqual([])
    expect(matches('./hand.r', unnamed)).toEqual([' > hand.r'])
  })

  it('tells nested nodes of one name apart by repeating it', () => {
    const nested: GltfNode[] = [{ name: 'slot', children: [{ name: 'slot', children: [] }] }]
    expect(matches('slot', nested)).toEqual(['(root) > slot', 'slot > slot'])
    expect(matches('slot/slot', nested)).toEqual(['slot > slot'])
  })
})
