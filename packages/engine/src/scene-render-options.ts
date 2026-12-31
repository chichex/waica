import { depthOfFieldIssues, resolveDepthOfField, type DepthOfFieldEffect } from './depth-of-field-options.js'
import { isFiniteNumber, shown } from './scene-field-issues.js'
import {
  block, colorIssue, hexColorOr, imageIssue, isImagePath, isRecord, rangedOr, rangeIssue, recordOf, switchIssue, type SceneRenderIssue,
} from './scene-render-fields.js'
import type { SceneLightingJson, ScenePostJson } from './scene.js'

/** The Ambient Light: a `#rrggbb` color and an intensity in 0..1. */
export interface AmbientLight {
  color: string
  intensity: number
}

/** A 3D scene's Environment Light (issue #447): light and reflections from its surroundings. */
export interface EnvironmentLight {
  /** The equirectangular image it comes from; null for the neutral indoor one. */
  image: string | null
  /** 0 none, 1 as the image is, up to 4. */
  intensity: number
}

/** What every sky has beside its picture. */
interface SkyLook {
  /** Degrees it is turned around the vertical axis; it has no limits, so a game may keep adding to it. */
  rotation: number
  /** 0 black, 1 as its picture is, up to 4. */
  intensity: number
}

/** A 3D scene's sky that comes from one equirectangular image (issue #481). */
export interface EquirectangularSky extends SkyLook {
  /** Null while it has none: the scene's background color shows. */
  image: string | null
  faces: null
}

/** A 3D scene's sky that comes from the six images of a cube map (issue #481). */
export interface CubeMapSky extends SkyLook {
  image: null
  /** In this order: +x, -x, +y, -y, +z, -z. */
  faces: string[]
}

export type SceneSky = EquirectangularSky | CubeMapSky

export type FogKind = 'linear' | 'exponential'

/** A 3D scene's fog that starts at one distance from the camera and is full at another (issue #476). */
export interface LinearFog {
  kind: 'linear'
  /** `#rrggbb`; null for the scene's background color. */
  color: string | null
  /** World units from the camera, along its view, where it starts. */
  near: number
  /** World units from the camera, along its view, where nothing shows through it. */
  far: number
}

/** A 3D scene's fog that thickens from the camera on (issue #476). */
export interface ExponentialFog {
  kind: 'exponential'
  /** `#rrggbb`; null for the scene's background color. */
  color: string | null
  /** How fast it thickens with the distance: 0 none, up to 1. */
  density: number
}

export type SceneFog = LinearFog | ExponentialFog

/** What a fog of each kind takes for the numbers it leaves out. Without a kind it is linear, and without a color it has the background's. */
export const FOG_DEFAULTS = { linear: { near: 20, far: 100 }, exponential: { density: 0.02 } } as const

export interface VignetteEffect {
  /** How dark the corners get: 0 none, 1 black. */
  intensity: number
  /** Where the darkening starts, from the centre (0) to the corners (1). */
  radius: number
}

export interface ColorGradeEffect {
  /** A `#rrggbb` multiplier over the frame. */
  tint: string
  /** 1 leaves contrast unchanged; 0 flattens to grey, 2 doubles it. */
  contrast: number
  /** 1 leaves saturation unchanged; 0 is greyscale, 2 doubles it. */
  saturation: number
}

export interface BloomEffect {
  /** How bright the halo is: 0 none, up to 4. */
  intensity: number
  /** How far the halo spreads, from 0 (close to the light) to 1. */
  radius: number
  /** The linear light, in a pixel's brightest channel, above which it spreads a halo: 1 is white, 0 is any light. */
  threshold: number
}

/** What a bloom takes for the fields it leaves out: light above white glows, an ordinary lit wall does not. */
export const BLOOM_DEFAULTS: Readonly<BloomEffect> = { intensity: 0.5, radius: 0.5, threshold: 1 }

export interface AmbientOcclusionEffect {
  /** How dark the Ambient Light gets in corners and contacts: 0 none, 1 as computed, 2 twice as much. */
  intensity: number
  /** How far around a point, in world units, an object takes Ambient Light from it. */
  radius: number
}

/** What an ambient occlusion takes for the fields it leaves out: it shows at the scale of a character. */
export const AMBIENT_OCCLUSION_DEFAULTS: Readonly<AmbientOcclusionEffect> = { intensity: 1, radius: 0.5 }

/** The scene's Post Effects; null, false or a neutral 1 is an effect that is off. */
export interface PostEffectsState {
  vignette: VignetteEffect | null
  colorGrade: ColorGradeEffect | null
  /** High dynamic range with ACES tone mapping; only a 3D scene has it. */
  hdr: boolean
  /** The halo of light above its threshold; only a scene in high dynamic range has it. */
  bloom: BloomEffect | null
  /** The shade of corners and contacts in the Ambient Light; only a 3D scene has it. */
  ambientOcclusion: AmbientOcclusionEffect | null
  /** A 3D effect, omitted when not configured. */
  depthOfField?: DepthOfFieldEffect
  /** A multiplier of the frame's light: 1 leaves it unchanged. */
  exposure: number
  /** The midtones' brightness: 1 leaves them unchanged, above 1 brightens them. */
  gamma: number
}

const WHITE = '#ffffff'

/** A sky with no picture yet, and what one takes for the fields it leaves out. */
const BLANK_SKY: SceneSky = { image: null, faces: null, rotation: 0, intensity: 1 }

/**
 * The scene's starting Ambient Light: full white light unless `render.lighting.ambient`
 * says otherwise. Runtime clamping (inference 11): an out-of-range value is
 * clamped and an unreadable one falls back to its default, never thrown.
 */
export function resolveAmbientLight(json: SceneLightingJson | undefined): AmbientLight {
  const ambient = recordOf(recordOf(json).ambient)
  return {
    color: hexColorOr(ambient.color, WHITE),
    intensity: rangedOr(ambient.intensity, 'render.lighting.ambient.intensity', 1),
  }
}

/** An Environment Light's intensity as the runtime applies it, clamped; anything unreadable is `fallback`. */
export function resolveEnvironmentIntensity(value: unknown, fallback: number): number {
  return rangedOr(value, 'render.lighting.environment.intensity', fallback)
}

/** The Environment Light `render.lighting.environment` declares; null when it declares none. An empty image is no image. */
export function resolveEnvironmentLight(json: SceneLightingJson | undefined): EnvironmentLight | null {
  const { environment } = recordOf(json)
  if (!isRecord(environment)) return null
  const { image, intensity } = environment
  return {
    image: isImagePath(image) ? image : null,
    intensity: resolveEnvironmentIntensity(intensity, 1),
  }
}

/** Six images, one for each side of a cube map: with a side still missing they are none. */
function isCubeMap(value: unknown): value is string[] {
  // Array.from: every() skips the holes of a list with some sides never set.
  return Array.isArray(value) && value.length === 6 && Array.from(value).every(isImagePath)
}

/**
 * A sky as the runtime applies it, clamped; null when `value` is none. What `value` leaves out, or cannot be read, stays
 * as `current` has it. An `image` takes the place of the `faces` and the other way round. With both, the `image` stays,
 * unless it is the one `current` has: a copy of that sky with other `faces` brings it along.
 */
export function resolveSky(value: unknown, current: SceneSky | null = null): SceneSky | null {
  if (!isRecord(value)) return null
  const from = current ?? BLANK_SKY
  const { image, faces } = value
  const rotation = isFiniteNumber(value.rotation) ? value.rotation : from.rotation
  const intensity = rangedOr(value.intensity, 'render.lighting.sky.intensity', from.intensity)
  const cubeMap = isCubeMap(faces)
  if (isImagePath(image) && !(cubeMap && image === from.image)) return { image, faces: null, rotation, intensity }
  if (cubeMap) return { image: null, faces: [...faces], rotation, intensity }
  return { ...from, rotation, intensity }
}

function isFogKind(value: unknown): value is FogKind {
  return value === 'linear' || value === 'exponential'
}

/** A fog of `kind` with its default numbers. */
function newFog(kind: FogKind, color: string | null): SceneFog {
  return kind === 'linear' ? { kind, color, ...FOG_DEFAULTS.linear } : { kind, color, ...FOG_DEFAULTS.exponential }
}

/** `from` with the fields of its kind that `value` has, clamped; one that cannot be read stays as it is in `from`. */
function withFogFields(value: Record<string, unknown>, from: SceneFog): SceneFog {
  const color = value.color === null ? null : hexColorOr(value.color, '') || from.color
  if (from.kind === 'exponential') return { ...from, color, density: rangedOr(value.density, 'render.lighting.fog.density', from.density) }
  return {
    ...from,
    color,
    near: rangedOr(value.near, 'render.lighting.fog.near', from.near),
    far: rangedOr(value.far, 'render.lighting.fog.far', from.far),
  }
}

/**
 * A fog as the runtime applies it, clamped; null when `value` is none. What `value` leaves out stays as `current` has
 * it, but another kind than `current`'s starts from its own default numbers. A `color` of null is the background's.
 */
export function resolveFog(value: unknown, current: SceneFog | null = null): SceneFog | null {
  if (!isRecord(value)) return null
  const from = current ?? newFog('linear', null)
  const kind = isFogKind(value.kind) ? value.kind : from.kind
  return withFogFields(value, kind === from.kind ? from : newFog(kind, from.color))
}

/** A vignette as the runtime applies it, clamped; null when the scene has none. */
export function resolveVignette(value: unknown): VignetteEffect | null {
  if (!isRecord(value)) return null
  return {
    intensity: rangedOr(value.intensity, 'render.post.vignette.intensity', 0.5),
    radius: rangedOr(value.radius, 'render.post.vignette.radius', 0.5),
  }
}

/** A color grade as the runtime applies it, absent fields neutral; null when the scene has none. */
export function resolveColorGrade(value: unknown): ColorGradeEffect | null {
  if (!isRecord(value)) return null
  return {
    tint: hexColorOr(value.tint, WHITE),
    contrast: rangedOr(value.contrast, 'render.post.colorGrade.contrast', 1),
    saturation: rangedOr(value.saturation, 'render.post.colorGrade.saturation', 1),
  }
}

/** A bloom as the runtime applies it, clamped, absent fields at their defaults; null when the scene has none. */
export function resolveBloom(value: unknown): BloomEffect | null {
  if (!isRecord(value)) return null
  return {
    intensity: rangedOr(value.intensity, 'render.post.bloom.intensity', BLOOM_DEFAULTS.intensity),
    radius: rangedOr(value.radius, 'render.post.bloom.radius', BLOOM_DEFAULTS.radius),
    threshold: rangedOr(value.threshold, 'render.post.bloom.threshold', BLOOM_DEFAULTS.threshold),
  }
}

/** An ambient occlusion as the runtime applies it, clamped, absent fields at their defaults; null when the scene has none. */
export function resolveAmbientOcclusion(value: unknown): AmbientOcclusionEffect | null {
  if (!isRecord(value)) return null
  return {
    intensity: rangedOr(value.intensity, 'render.post.ambientOcclusion.intensity', AMBIENT_OCCLUSION_DEFAULTS.intensity),
    radius: rangedOr(value.radius, 'render.post.ambientOcclusion.radius', AMBIENT_OCCLUSION_DEFAULTS.radius),
  }
}

/** An exposure as the runtime applies it, clamped; anything unreadable is the neutral 1. */
export function resolveExposure(value: unknown): number {
  return rangedOr(value, 'render.post.exposure', 1)
}

/** A gamma as the runtime applies it, clamped; anything unreadable is the neutral 1. */
export function resolveGamma(value: unknown): number {
  return rangedOr(value, 'render.post.gamma', 1)
}

/** The scene's starting Post Effects: every one off unless `render.post` turns it on. */
export function resolvePostEffects(json: ScenePostJson | undefined): PostEffectsState {
  const post = recordOf(json)
  const depthOfField = resolveDepthOfField(post.depthOfField)
  return {
    vignette: resolveVignette(post.vignette),
    colorGrade: resolveColorGrade(post.colorGrade),
    hdr: post.hdr === true,
    bloom: resolveBloom(post.bloom),
    ambientOcclusion: resolveAmbientOcclusion(post.ambientOcclusion),
    ...(depthOfField ? { depthOfField } : {}),
    exposure: resolveExposure(post.exposure),
    gamma: resolveGamma(post.gamma),
  }
}

function environmentIssues(lighting: Record<string, unknown>, issues: SceneRenderIssue[]): void {
  const environment = block(lighting, 'render.lighting.environment', issues)
  if (!environment) return
  // An empty image is the neutral environment, as an absent one.
  if (environment.image !== undefined && environment.image !== '') imageIssue('render.lighting.environment.image', environment.image, issues)
  if (environment.intensity !== undefined) rangeIssue('render.lighting.environment.intensity', environment.intensity, issues)
}

/** What a sky's `faces` have that makes no cube map. */
function cubeMapIssues(faces: unknown, issues: SceneRenderIssue[]): void {
  const field = 'render.lighting.sky.faces'
  if (Array.isArray(faces) && faces.length === 6) {
    faces.forEach((face: unknown, side) => imageIssue(`${field}[${side}]`, face, issues))
    return
  }
  const got = Array.isArray(faces) ? faces.length : shown(faces)
  issues.push({ field, message: `${field} must be a list of six images, in the order +x, -x, +y, -y, +z, -z; got ${got}.` })
}

function skyIssues(lighting: Record<string, unknown>, issues: SceneRenderIssue[]): void {
  const field = 'render.lighting.sky'
  const sky = block(lighting, field, issues)
  if (!sky) return
  const { image, faces, rotation, intensity } = sky
  if ((image === undefined) === (faces === undefined)) {
    const got = image === undefined ? 'neither' : 'both'
    issues.push({ field, message: `${field} takes either an equirectangular image or the six faces of a cube map; got ${got}.` })
  }
  if (image !== undefined) imageIssue(`${field}.image`, image, issues)
  if (faces !== undefined) cubeMapIssues(faces, issues)
  if (rotation !== undefined && !isFiniteNumber(rotation)) {
    issues.push({ field: `${field}.rotation`, message: `${field}.rotation must be a number of degrees; got ${shown(rotation)}.` })
  }
  if (intensity !== undefined) rangeIssue(`${field}.intensity`, intensity, issues)
}

/** The fog's numbers that are out of range or belong to the other kind of fog; an absent one takes its default. */
function fogNumberIssues(fog: Record<string, unknown>, kind: unknown, issues: SceneRenderIssue[]): void {
  for (const name of ['near', 'far', 'density'] as const) {
    if (fog[name] === undefined) continue
    const field = `render.lighting.fog.${name}` as const
    const owner: FogKind = name === 'density' ? 'exponential' : 'linear'
    if (isFogKind(kind) && kind !== owner) issues.push({ field, message: `${field} is for a fog of kind '${owner}'; this one is '${kind}'.` })
    else rangeIssue(field, fog[name], issues)
  }
}

/** A linear fog that is full before it starts, the defaults of what it leaves out included. */
function fogReachIssue(fog: Record<string, unknown>, issues: SceneRenderIssue[]): void {
  const resolved = resolveFog(fog)
  if (resolved?.kind !== 'linear' || resolved.far > resolved.near) return
  const told = (name: 'near' | 'far'): string => `${name} ${resolved[name]}${fog[name] === undefined ? ' (the default)' : ''}`
  const field = 'render.lighting.fog.far'
  issues.push({ field, message: `${field} must be greater than near; got ${told('far')} and ${told('near')}.` })
}

function fogIssues(lighting: Record<string, unknown>, issues: SceneRenderIssue[]): void {
  const fog = block(lighting, 'render.lighting.fog', issues)
  if (!fog) return
  const { kind = 'linear' } = fog
  if (!isFogKind(kind)) {
    const field = 'render.lighting.fog.kind'
    issues.push({ field, message: `${field} must be 'linear' or 'exponential'; got ${shown(kind)}.` })
  }
  colorIssue('render.lighting.fog.color', fog.color, issues)
  fogNumberIssues(fog, kind, issues)
  // One issue per field: a distance already reported is not compared with the other.
  const isDistanceReported = issues.some(({ field }) => field === 'render.lighting.fog.near' || field === 'render.lighting.fog.far')
  if (!isDistanceReported) fogReachIssue(fog, issues)
}

function lightingIssues(render: Record<string, unknown>, issues: SceneRenderIssue[]): void {
  const lighting = block(render, 'render.lighting', issues)
  if (!lighting) return
  environmentIssues(lighting, issues)
  skyIssues(lighting, issues)
  fogIssues(lighting, issues)
  const ambient = block(lighting, 'render.lighting.ambient', issues)
  if (!ambient) return
  colorIssue('render.lighting.ambient.color', ambient.color, issues)
  if (ambient.intensity !== undefined) rangeIssue('render.lighting.ambient.intensity', ambient.intensity, issues)
}

/** The bloom's out-of-range fields; an absent one takes its default. */
function bloomIssues(post: Record<string, unknown>, issues: SceneRenderIssue[]): void {
  const bloom = block(post, 'render.post.bloom', issues)
  if (!bloom) return
  for (const name of ['intensity', 'radius', 'threshold'] as const) {
    if (bloom[name] !== undefined) rangeIssue(`render.post.bloom.${name}`, bloom[name], issues)
  }
}

/** The ambient occlusion's out-of-range fields; an absent one takes its default. */
function ambientOcclusionIssues(post: Record<string, unknown>, issues: SceneRenderIssue[]): void {
  const occlusion = block(post, 'render.post.ambientOcclusion', issues)
  if (!occlusion) return
  for (const name of ['intensity', 'radius'] as const) {
    if (occlusion[name] !== undefined) rangeIssue(`render.post.ambientOcclusion.${name}`, occlusion[name], issues)
  }
}

function postIssues(render: Record<string, unknown>, issues: SceneRenderIssue[]): void {
  const post = block(render, 'render.post', issues)
  if (!post) return
  switchIssue('render.post.hdr', post.hdr, issues)
  bloomIssues(post, issues)
  ambientOcclusionIssues(post, issues)
  issues.push(...depthOfFieldIssues(post.depthOfField))
  if (post.exposure !== undefined) rangeIssue('render.post.exposure', post.exposure, issues)
  if (post.gamma !== undefined) rangeIssue('render.post.gamma', post.gamma, issues)
  const vignette = block(post, 'render.post.vignette', issues)
  if (vignette) {
    rangeIssue('render.post.vignette.intensity', vignette.intensity, issues)
    rangeIssue('render.post.vignette.radius', vignette.radius, issues)
  }
  const grade = block(post, 'render.post.colorGrade', issues)
  if (!grade) return
  colorIssue('render.post.colorGrade.tint', grade.tint, issues)
  if (grade.contrast !== undefined) rangeIssue('render.post.colorGrade.contrast', grade.contrast, issues)
  if (grade.saturation !== undefined) rangeIssue('render.post.colorGrade.saturation', grade.saturation, issues)
}

/**
 * Every field of a scene's `render.lighting` and `render.post` that is
 * outside its range, and a `render.pixelPerfect` that is not a boolean, each
 * with a message naming the field and what it takes — what the MCP scene
 * validation reports (CA-2). Other render fields are not checked here.
 */
export function sceneRenderIssues(render: unknown): SceneRenderIssue[] {
  if (!isRecord(render)) return []
  const issues: SceneRenderIssue[] = []
  lightingIssues(render, issues)
  postIssues(render, issues)
  // ADR 0040.
  switchIssue('render.pixelPerfect', render.pixelPerfect, issues)
  return issues
}
