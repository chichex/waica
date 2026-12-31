// The particles of the selected ParticleEmitter3D on the live Game (issue
// #453): in edit mode, where no component steps, the stage advances that
// emitter alone, one ParticleEmitter3D.previewStep per frame. Nothing else
// moves, and nothing is written.
import { ParticleEmitter3D, type Game } from '@waica/engine'
import { previewClock } from './viewport-blend-preview'

/**
 * The particle preview's frames on one Game: each steps the emitter of the
 * entity named `selected`, and one that is no longer selected loses its
 * particles.
 */
export function particlePreviewFrames(game: Game): (selected: string | null, nominal: number) => void {
  const clock = previewClock()
  let previewed: ParticleEmitter3D | undefined
  return (selected, nominal) => {
    const emitter = selected === null ? undefined : game.find(selected)?.get(ParticleEmitter3D)
    if (emitter !== previewed) {
      previewed?.previewReset()
      clock.stop()
      previewed = emitter
    }
    emitter?.previewStep(clock.step(nominal))
  }
}
