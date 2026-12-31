// Animation: clips, sprite sheets, Facings and the Animation Contract, the Animator.
export {
  installDirectionalAnimation,
  installedDirectionalAnimation,
  isAnimationFacingProvider,
  resolveDirectionalClip,
} from '../animation/directional.js'
export type {
  AnimationFacingProvider,
  DirectionalAnimation,
  DirectionalFallback,
  ResolvedDirectionalClip,
} from '../animation/directional.js'
export { clipCoverage, directionGaps, drawnFacings, isPlayableClip, type DirectionGap, type FacingCoverage, type FacingCoverageKind } from '../animation/clip-coverage.js'
export { isClipTarget, type ClipTarget } from '../animation/clip-target.js'
export { Animator, DEFAULT_BLEND_SMOOTHING } from '../components/animator.js'
export type { AnimatorBlend, AnimatorBlendPoint, AnimatorClipOverride, AnimatorLayer, AnimatorLayerState, AnimatorState, MappedAnimationFile } from '../components/animator.js'
export { poseHash } from '../animation/pose-hash.js'
export { AnimatedSprite } from '../components/animated-sprite.js'
export { ClipPlayer } from '../animation/clip-player.js'
export type { ClipDef } from '../animation/clip-player.js'
export { sheetCell, sheetFrameCount, locateFrame } from '../animation/sheet.js'
export type { SheetGridParams, SheetCell, SheetDef } from '../animation/sheet.js'
export { resolveClip, missingClips } from '../animation/contract.js'
export type { AnimationContract } from '../animation/contract.js'
