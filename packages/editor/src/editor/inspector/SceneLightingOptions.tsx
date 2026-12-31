import {
  AMBIENT_OCCLUSION_DEFAULTS, BLOOM_DEFAULTS, FOG_DEFAULTS, resolveSceneSpace,
  type FogKind, type SceneFogJson, type SceneJson, type SceneLightingJson, type ScenePostJson,
} from '@waica/engine'
import { DepthOfFieldOptions } from './SceneDepthOfFieldOptions'
import { TextureParamRow } from './param-kind-rows'
import { ColorRow, NumberRow, Switch } from './render-option-rows'
import { SkyOptions } from './SceneSkyOptions'

type RenderProp = (key: string, value: unknown) => void

const AMBIENT_DEFAULT = { color: '#ffffff', intensity: 1 }
const ENVIRONMENT_DEFAULT = { intensity: 1 }
/** What a fog's own color starts from: the background of a Game that sets none. */
const FOG_COLOR_DEFAULT = '#1a1a2e'
const VIGNETTE_DEFAULT = { intensity: 0.5, radius: 0.5 }
const GRADE_DEFAULT = { tint: '#ffffff', contrast: 1, saturation: 1 }

/** A render block without its fields that are off (undefined); undefined, which removes the block, once none is left. */
function withoutOff(block: object): Record<string, unknown> | undefined {
  const kept = Object.entries(block).filter(([, field]) => field !== undefined)
  return kept.length > 0 ? Object.fromEntries(kept) : undefined
}

interface LightingBlockProps {
  lighting: SceneLightingJson | undefined
  setLighting: (next: SceneLightingJson) => void
}

/** The Ambient Light switch and, while on, its color and intensity. */
function AmbientOptions({ lighting, setLighting }: LightingBlockProps) {
  const ambient = lighting?.ambient && { ...AMBIENT_DEFAULT, ...lighting.ambient }
  return (
    <>
      <Switch
        label="Scene lighting"
        checked={ambient !== undefined}
        onToggle={(on) => setLighting({ ...lighting, ambient: on ? AMBIENT_DEFAULT : undefined })}
        hint="Lights and Ambient Light: everything drawn is darkened where no Light reaches, except Emissive drawables"
      />
      {ambient && (
        <>
          <ColorRow label="Ambient color" value={ambient.color}
            onValue={(color) => setLighting({ ...lighting, ambient: { ...ambient, color } })} />
          <NumberRow label="Ambient intensity" value={ambient.intensity} min={0} max={1} step={0.05}
            onValue={(intensity) => setLighting({ ...lighting, ambient: { ...ambient, intensity } })} />
        </>
      )}
    </>
  )
}

/** The Environment Light switch and, while on, its intensity and image; no image is the neutral environment. */
function EnvironmentOptions({ lighting, setLighting }: LightingBlockProps) {
  const environment = lighting?.environment && { ...ENVIRONMENT_DEFAULT, ...lighting.environment }
  const setImage = (image: unknown): void => {
    const chosen = typeof image === 'string' && image !== '' ? { image } : {}
    setLighting({ ...lighting, environment: { intensity: environment?.intensity, ...chosen } })
  }
  return (
    <>
      <Switch
        label="Environment"
        checked={environment !== undefined}
        onToggle={(on) => setLighting({ ...lighting, environment: on ? ENVIRONMENT_DEFAULT : undefined })}
        hint="Lights Models from every side and gives metal and glossy ones something to reflect: a neutral room, or an equirectangular image"
      />
      {environment && (
        <>
          <NumberRow label="Environment intensity" value={environment.intensity} min={0} max={4} step={0.05}
            onValue={(intensity) => setLighting({ ...lighting, environment: { ...environment, intensity } })} />
          <TextureParamRow name={<span>Environment image</span>} value={environment.image} onChange={setImage} />
        </>
      )}
    </>
  )
}

/** A fog of `kind` with the engine's defaults, and `color` if it has one of its own. */
function fogOfKind(kind: FogKind, color?: string): SceneFogJson {
  const own = color === undefined ? {} : { color }
  return kind === 'linear' ? { kind, ...FOG_DEFAULTS.linear, ...own } : { kind, ...FOG_DEFAULTS.exponential, ...own }
}

interface FogBlockProps {
  fog: SceneFogJson
  setFog: (next: SceneFogJson) => void
}

/** The numbers of the fog's kind. One the scene leaves out shows the engine's default. */
function FogNumbers({ fog, setFog }: FogBlockProps) {
  if (fog.kind === 'exponential') {
    return (
      <NumberRow label="Fog density" value={fog.density ?? FOG_DEFAULTS.exponential.density} min={0} max={1} step={0.005}
        onValue={(density) => setFog({ ...fog, density })} />
    )
  }
  return (
    <>
      <NumberRow label="Fog start" value={fog.near ?? FOG_DEFAULTS.linear.near} min={0} step={1}
        onValue={(near) => setFog({ ...fog, near })} />
      <NumberRow label="Fog end" value={fog.far ?? FOG_DEFAULTS.linear.far} min={0} step={1}
        onValue={(far) => setFog({ ...fog, far })} />
    </>
  )
}

/** The fog's own color; off, the scene writes none and the fog has the background's. */
function FogColor({ fog, setFog }: FogBlockProps) {
  const setColor = (color: string | undefined): void => {
    const next = { ...fog, color }
    if (color === undefined) delete next.color
    setFog(next)
  }
  return (
    <>
      <Switch
        label="Own fog color"
        checked={fog.color !== undefined}
        onToggle={(on) => setColor(on ? FOG_COLOR_DEFAULT : undefined)}
        hint="Off, the fog has the color of the background, so the horizon shows no line"
      />
      {fog.color !== undefined && <ColorRow label="Fog color" value={fog.color} onValue={setColor} />}
    </>
  )
}

/** The fog switch of a 3D scene (issue #476) and, while on, its kind, the numbers of that kind and its color. Another kind starts from its default numbers and keeps the color. */
function FogOptions({ lighting, setLighting }: LightingBlockProps) {
  const fog = lighting?.fog
  const setFog = (next: SceneFogJson | undefined): void => setLighting({ ...lighting, fog: next })
  return (
    <>
      <Switch
        label="Fog"
        checked={fog !== undefined}
        onToggle={(on) => setFog(on ? fogOfKind('linear') : undefined)}
        hint="What is far fades into one color. A linear one starts and is full at two distances, in world units; an exponential one thickens from the camera on"
      />
      {fog && (
        <>
          <label className="ed-row">
            <span>Fog kind</span>
            <select aria-label="Fog kind" value={fog.kind === 'exponential' ? 'exponential' : 'linear'}
              onChange={(e) => setFog(fogOfKind(e.target.value === 'exponential' ? 'exponential' : 'linear', fog.color))}>
              <option value="linear">linear</option>
              <option value="exponential">exponential</option>
            </select>
          </label>
          <FogNumbers fog={fog} setFog={setFog} />
          <FogColor fog={fog} setFog={setFog} />
        </>
      )}
    </>
  )
}

/**
 * The scene's Ambient Light (issue #78) and, in a 3D scene, its Environment Light (issue #447), its sky (issue #481) and
 * its fog (issue #476), written to render.lighting; none left removes it.
 */
export function LightingOptions({ scene, onRenderProp }: { scene: SceneJson; onRenderProp: RenderProp }) {
  const lighting = scene.render?.lighting
  const threeD = resolveSceneSpace(scene.render) === '3d'
  const setLighting = (next: SceneLightingJson): void => onRenderProp('lighting', withoutOff(next))
  return (
    <>
      <AmbientOptions lighting={lighting} setLighting={setLighting} />
      {threeD && <EnvironmentOptions lighting={lighting} setLighting={setLighting} />}
      {threeD && <SkyOptions sky={lighting?.sky} setSky={(sky) => setLighting({ ...lighting, sky })} />}
      {threeD && <FogOptions lighting={lighting} setLighting={setLighting} />}
    </>
  )
}

type PostSetter = (next: ScenePostJson) => void

/** The vignette switch and, while on, its intensity and radius. */
function VignetteOptions({ post, setPost }: { post: ScenePostJson | undefined; setPost: PostSetter }) {
  const vignette = post?.vignette
  return (
    <>
      <Switch
        label="Vignette"
        checked={vignette !== undefined}
        onToggle={(on) => setPost({ ...post, vignette: on ? VIGNETTE_DEFAULT : undefined })}
        hint="Darkens the frame towards its corners"
      />
      {vignette && (
        <>
          <NumberRow label="Vignette intensity" value={vignette.intensity} min={0} max={1} step={0.05}
            onValue={(intensity) => setPost({ ...post, vignette: { ...vignette, intensity } })} />
          <NumberRow label="Vignette radius" value={vignette.radius} min={0} max={1} step={0.05}
            onValue={(radius) => setPost({ ...post, vignette: { ...vignette, radius } })} />
        </>
      )}
    </>
  )
}

/** The color grade switch and, while on, its tint, contrast and saturation. */
function ColorGradeOptions({ post, setPost }: { post: ScenePostJson | undefined; setPost: PostSetter }) {
  const grade = post?.colorGrade && { ...GRADE_DEFAULT, ...post.colorGrade }
  return (
    <>
      <Switch
        label="Color grade"
        checked={grade !== undefined}
        onToggle={(on) => setPost({ ...post, colorGrade: on ? GRADE_DEFAULT : undefined })}
        hint="Tints the frame and shifts its contrast and saturation"
      />
      {grade && (
        <>
          <ColorRow label="Grade tint" value={grade.tint} onValue={(tint) => setPost({ ...post, colorGrade: { ...grade, tint } })} />
          <NumberRow label="Contrast" value={grade.contrast} min={0} max={2} step={0.05}
            onValue={(contrast) => setPost({ ...post, colorGrade: { ...grade, contrast } })} />
          <NumberRow label="Saturation" value={grade.saturation} min={0} max={2} step={0.05}
            onValue={(saturation) => setPost({ ...post, colorGrade: { ...grade, saturation } })} />
        </>
      )}
    </>
  )
}

/** The scene's exposure and gamma (issue #434); the neutral 1 leaves the field out of the scene. */
function BrightnessOptions({ post, setPost }: { post: ScenePostJson | undefined; setPost: PostSetter }) {
  const declared = (value: number): number | undefined => (value === 1 ? undefined : value)
  return (
    <>
      <NumberRow label="Exposure" value={post?.exposure ?? 1} min={0} max={8} step={0.05}
        onValue={(exposure) => setPost({ ...post, exposure: declared(exposure) })} />
      <NumberRow label="Gamma" value={post?.gamma ?? 1} min={0} max={4} step={0.05}
        onValue={(gamma) => setPost({ ...post, gamma: declared(gamma) })} />
      <div className="ed-hint">Exposure multiplies the frame&apos;s light; a gamma above 1 brightens its midtones. 1 leaves both unchanged</div>
    </>
  )
}

/**
 * The bloom switch, which needs high dynamic range, and, with both on, its intensity, radius and threshold (issue #442).
 * A field the scene leaves out shows the engine's default.
 */
function BloomOptions({ post, setPost }: { post: ScenePostJson | undefined; setPost: PostSetter }) {
  const bloom = post?.bloom && { ...BLOOM_DEFAULTS, ...post.bloom }
  const hdr = post?.hdr === true
  return (
    <>
      <Switch
        label="Bloom"
        checked={bloom !== undefined}
        disabled={!hdr}
        onToggle={(on) => setPost({ ...post, bloom: on ? { ...BLOOM_DEFAULTS } : undefined })}
        hint="Light brighter than the threshold spreads a halo; 1 is white. Needs high dynamic range"
      />
      {hdr && bloom && (
        <>
          <NumberRow label="Bloom intensity" value={bloom.intensity} min={0} max={4} step={0.05}
            onValue={(intensity) => setPost({ ...post, bloom: { ...bloom, intensity } })} />
          <NumberRow label="Bloom radius" value={bloom.radius} min={0} max={1} step={0.05}
            onValue={(radius) => setPost({ ...post, bloom: { ...bloom, radius } })} />
          <NumberRow label="Bloom threshold" value={bloom.threshold} min={0} step={0.05}
            onValue={(threshold) => setPost({ ...post, bloom: { ...bloom, threshold } })} />
        </>
      )}
    </>
  )
}

/** What only a 3D scene has: high dynamic range (issue #434) and the bloom that needs it, which goes when it does. */
function HighRangeOptions({ post, setPost }: { post: ScenePostJson | undefined; setPost: PostSetter }) {
  return (
    <>
      <Switch
        label="High dynamic range"
        checked={post?.hdr === true}
        onToggle={(on) => setPost(on ? { ...post, hdr: true } : { ...post, hdr: undefined, bloom: undefined })}
        hint="Light brighter than white rolls off with ACES tone mapping instead of clipping"
      />
      <BloomOptions post={post} setPost={setPost} />
    </>
  )
}

/**
 * The ambient occlusion switch of a 3D scene and, while on, its intensity and radius (issue #451). A field the scene
 * leaves out shows the engine's default.
 */
function AmbientOcclusionOptions({ post, setPost }: { post: ScenePostJson | undefined; setPost: PostSetter }) {
  const occlusion = post?.ambientOcclusion && { ...AMBIENT_OCCLUSION_DEFAULTS, ...post.ambientOcclusion }
  return (
    <>
      <Switch
        label="Ambient occlusion"
        checked={occlusion !== undefined}
        onToggle={(on) => setPost({ ...post, ambientOcclusion: on ? { ...AMBIENT_OCCLUSION_DEFAULTS } : undefined })}
        hint="Darkens the Ambient Light in corners and where objects touch. The radius is in world units"
      />
      {occlusion && (
        <>
          <NumberRow label="Occlusion intensity" value={occlusion.intensity} min={0} max={2} step={0.05}
            onValue={(intensity) => setPost({ ...post, ambientOcclusion: { ...occlusion, intensity } })} />
          <NumberRow label="Occlusion radius" value={occlusion.radius} min={0} max={10} step={0.05}
            onValue={(radius) => setPost({ ...post, ambientOcclusion: { ...occlusion, radius } })} />
        </>
      )}
    </>
  )
}

/** The scene's Post Effects (issue #78), written to render.post; none left removes it. */
export function PostOptions({ scene, onRenderProp }: { scene: SceneJson; onRenderProp: RenderProp }) {
  const post = scene.render?.post
  const threeD = resolveSceneSpace(scene.render) === '3d'
  const setPost: PostSetter = (next) => onRenderProp('post', withoutOff(next))
  return (
    <>
      {threeD && <HighRangeOptions post={post} setPost={setPost} />}
      {threeD && <AmbientOcclusionOptions post={post} setPost={setPost} />}
      {threeD && <DepthOfFieldOptions effect={post?.depthOfField} onChange={(depthOfField) => setPost({ ...post, depthOfField })} />}
      <BrightnessOptions post={post} setPost={setPost} />
      <VignetteOptions post={post} setPost={setPost} />
      <ColorGradeOptions post={post} setPost={setPost} />
    </>
  )
}
