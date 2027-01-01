import { describe, expect, it } from 'vitest'
import * as animation from './api/animation.js'
import * as assets from './api/assets.js'
import * as audio from './api/audio.js'
import * as camera from './api/camera.js'
import * as collision from './api/collision.js'
import * as entities from './api/entities.js'
import * as game from './api/game.js'
import * as input from './api/input.js'
import * as lighting from './api/lighting.js'
import * as logic from './api/logic.js'
import * as physics from './api/physics.js'
import * as platform from './api/platform.js'
import * as rendering from './api/rendering.js'
import * as runtime from './api/runtime.js'
import * as scenes from './api/scenes.js'
import * as ui from './api/ui.js'
import * as engine from './index.js'
import indexSource from './index.ts?raw'
import * as saves from './saves/index.js'

// The area barrels index.ts re-exports (issue #341), saves' own included.
const AREAS: Record<string, object> = {
  animation, assets, audio, camera, collision, entities, game, input, lighting,
  logic, physics, platform, rendering, runtime, saves, scenes, ui,
}

/** The only statements index.ts holds: an area barrel, saves' own barrel, or THREE. */
const INDEX_STATEMENT = /^export \* from '\.\/(api\/[a-z-]+|saves\/index)\.js'$|^export \* as THREE from 'three\/webgpu'$/

/** Which areas export each runtime name. */
function areasByName(): Map<string, string[]> {
  const byName = new Map<string, string[]>()
  for (const [area, barrel] of Object.entries(AREAS)) {
    for (const name of Object.keys(barrel)) byName.set(name, [...(byName.get(name) ?? []), area])
  }
  return byName
}

describe('the public API of @waica/engine', () => {
  it('exports each runtime name from exactly one area barrel', () => {
    const shared = [...areasByName()].filter(([, areas]) => areas.length > 1)
    expect(shared).toEqual([])
  })

  it('exports from index.ts exactly what the area barrels export, plus THREE', () => {
    const fromAreas = [...areasByName().keys(), 'THREE'].sort()
    expect(Object.keys(engine).sort()).toEqual(fromAreas)
  })

  it('exports createReflection3d (issue #553)', () => {
    expect(engine.createReflection3d).toBe(rendering.createReflection3d)
  })

  it('holds nothing in index.ts but barrels and THREE, so a type export cannot land there either', () => {
    // A type export leaves no runtime key, so only the source shows it.
    const statements = indexSource.split('\n').map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('//'))
    expect(statements.filter((line) => !INDEX_STATEMENT.test(line))).toEqual([])
  })
})
