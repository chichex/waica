import { AnimationMixer } from 'three/webgpu'
import type { ModelHandle } from '../assets/model-cache.js'
import { blendReaders, buildBlendSources } from './animator-blends.js'
import type { Animator } from './animator.js'
import { fileForModel, joinClips, type AnimationFile } from './animator-files.js'
import type { AnimatorLayers } from './animator-layers.js'
import { buildRootMotion } from './animator-root-motion.js'
import { ClipSource, configured } from './animator-sources.js'

interface AssemblyInputs {
  readonly model: ModelHandle
  readonly src: string
  readonly files: readonly AnimationFile[]
  readonly authoredBlends: () => Readonly<Record<string, unknown>>
  readonly layerMix: AnimatorLayers
  readonly value: (param: string) => number
  readonly warn: (key: string, message: string, level?: 'warn' | 'error') => void
}

/** Builds the actions for one mounted Model; playback and ownership stay with the Animator. */
export function assembleAnimator(animator: Animator, { model, src, files, authoredBlends, layerMix, value, warn }: AssemblyInputs) {
  const { entity, game, clips, rootBone, layers } = animator
  const mixer = new AnimationMixer(model.root)
  const joined = joinClips(model, files.map((file) => fileForModel(file, src, { assets: game.assets, warn })), {
    mismatch: (url) => {
      const why = 'has no clip that moves a node of the Model (their bones must have the same names, or a boneMap in src/game.json that pairs them); none of its clips plays'
      warn(`file:${url}`, `animation file "${url}" ${why}`, 'error')
    },
    nameIgnored: (url) => warn(`as:${url}`, `animation file "${url}" has several clips, so the "as" of its entry names none of them; they keep their names`),
  })
  const motion = buildRootMotion({ model: model.root, entity: entity.node, ...joined, clips, rootBone, layers, warn })
  const actions = motion.animations.map((clip) => new ClipSource(clip.name, configured(mixer.clipAction(clip), clips[clip.name]), motion.tracks.get(clip.name)))
  layerMix.build({ model: model.root, animations: motion.layerAnimations, clips, mixer, editing: game.editing })
  const blends = authoredBlends()
  const mixed = buildBlendSources({ blends, clips, mixer, animations: motion.animations, roots: motion.tracks, value, warn })
  const playable = new Set(mixed.map((blend) => blend.name))
  const readers = new Map(blendReaders(blends).filter(([name]) => playable.has(name)))
  return { mixer, motion, sources: [...actions, ...mixed], readers }
}
