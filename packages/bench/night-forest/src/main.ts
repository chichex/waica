import { Game, loadScene } from '@waica/engine'
import { FOREST_REGISTRY, FOREST_SCENE } from './forest.ts'

async function main(canvas: HTMLCanvasElement): Promise<void> {
  const game = new Game({ canvas })
  loadScene(game, FOREST_SCENE, FOREST_REGISTRY)
  // Assets Ready (ADR 0019), then the Render Backend (ADR 0025): WebGPU when the
  // browser offers it, otherwise WebGL2. Nothing pops in after the first frame.
  await game.assets.ready()
  await game.ready()
  game.start()
}

const canvas = document.querySelector<HTMLCanvasElement>('#game')
if (!canvas) throw new Error('missing <canvas id="game">')
main(canvas).catch((error: unknown) => {
  console.error('[waica] the night forest failed to start:', error)
})
