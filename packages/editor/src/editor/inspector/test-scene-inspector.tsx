// Test support for the scene Inspector's render options; no production module imports it.
import { render, screen } from '@testing-library/react'
import { useState } from 'react'
import type { SceneJson } from '@waica/engine'
import { setRenderProp } from '../../scene/ops'
import { HERO_ART, JUMP_SOUND } from '../inspector-test-support'
import { RefTargetsContext, referenceContextFor } from './ref-targets-context'
import { SceneInspector } from './SceneInspector'

export const BARE: SceneJson = { waicaScene: 3, entities: [] }

/** What the Inspector gives its pickers: a project with one image and one sound. */
const TARGETS = referenceContextFor({
  selection: null,
  prefabs: {},
  stats: {},
  actions: {},
  art: [HERO_ART, JUMP_SOUND],
  urlFor: (uri) => uri,
  onImportArt: async () => {},
})

/** The inspector over a live scene, committing each render edit through the editor's own op. */
function Harness({ initial, onScene }: { initial: SceneJson; onScene: (scene: SceneJson) => void }) {
  const [scene, setScene] = useState(initial)
  return (
    <RefTargetsContext.Provider value={TARGETS}>
      <SceneInspector
        scene={scene}
        onRenderProp={(key, value) => {
          const next = setRenderProp(scene, key, value)
          onScene(next)
          setScene(next)
        }}
      />
    </RefTargetsContext.Provider>
  )
}

/** Shows the inspector of `initial`; the list it returns grows with the scene each edit leaves. */
export function mountSceneInspector(initial: SceneJson = BARE): SceneJson[] {
  const scenes: SceneJson[] = []
  render(<Harness initial={initial} onScene={(scene) => scenes.push(scene)} />, { reactStrictMode: true })
  return scenes
}

export const field = (name: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(name)
