import { expect, it } from 'vitest'
import { prefabStageScene, STAGE_AMBIENT, STAGE_CAMERA } from './prefab-stage'

// Issue #297: the Prefab Stage is in its archetype's space.

it('keeps a 2D archetype’s prefab alone at the origin of a 2D scene, as before', () => {
  expect(prefabStageScene('tiles/ledge', 'ledge', '2d')).toEqual({ waicaScene: 2, entities: [{ name: 'ledge', prefab: 'tiles/ledge', position: [0, 0] }] })
})

it('puts a 3D archetype’s prefab at the origin of a 3D scene, lit by the stage’s ambient and seen from its three-quarter view', () => {
  expect(prefabStageScene('characters/player', 'player', '3d')).toEqual({
    waicaScene: 3,
    render: { space: '3d', lighting: { ambient: STAGE_AMBIENT } },
    camera: STAGE_CAMERA,
    entities: [{ name: 'player', prefab: 'characters/player', position: [0, 0, 0] }],
  })
})

it('builds a fresh scene each time, so an edit of one stage never reaches the shared constants', () => {
  const scene = prefabStageScene('tiles/torch', 'torch', '3d')
  expect(scene.camera).not.toBe(STAGE_CAMERA)
  expect(scene.render?.lighting?.ambient).not.toBe(STAGE_AMBIENT)
})
