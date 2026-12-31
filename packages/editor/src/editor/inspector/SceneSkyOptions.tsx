import type { SceneSkyJson } from '@waica/engine'
import { TextureParamRow } from './param-kind-rows'
import { NumberRow } from './render-option-rows'

/** What a sky comes from, and what the selector calls it. */
const KINDS = [
  { kind: 'none', label: 'none' },
  { kind: 'equirectangular', label: 'equirectangular image' },
  { kind: 'cube', label: 'cube map' },
] as const
type SkyKind = (typeof KINDS)[number]['kind']

/** The sides of a cube map, in the order of the scene's `faces`. */
const SIDES = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'] as const

/** An image a picker gave; none once it is cleared. */
const pathOf = (image: unknown): string => (typeof image === 'string' ? image : '')

/** With both an image and faces, written by hand, the engine draws the image. */
function kindOf(sky: SceneSkyJson | undefined): SkyKind {
  if (!sky) return 'none'
  return sky.faces === undefined || sky.image ? 'equirectangular' : 'cube'
}

/** How a sky is turned and how bright it is: with the engine's defaults, what stays when its images change. */
const lookOf = (sky: SceneSkyJson | undefined): Required<Pick<SceneSkyJson, 'rotation' | 'intensity'>> =>
  ({ rotation: sky?.rotation ?? 0, intensity: sky?.intensity ?? 1 })

/** A sky of `kind` whose images are still to be chosen, turned and as bright as the one before it. */
function newSky(kind: SkyKind, before: SceneSkyJson | undefined): SceneSkyJson | undefined {
  if (kind === 'none') return undefined
  return kind === 'cube' ? { ...lookOf(before), faces: SIDES.map(() => '') } : lookOf(before)
}

interface SkyBlockProps {
  sky: SceneSkyJson
  setSky: (next: SceneSkyJson) => void
}

function EquirectangularImage({ sky, setSky }: SkyBlockProps) {
  const setImage = (image: unknown): void => setSky({ ...lookOf(sky), ...(pathOf(image) ? { image: pathOf(image) } : {}) })
  return <TextureParamRow name={<span>Sky image</span>} value={sky.image} onChange={setImage} />
}

/** One row for each side; the sky shows once the six of them have an image. */
function CubeMapImages({ sky, setSky }: SkyBlockProps) {
  const faces = SIDES.map((_, index) => pathOf(sky.faces?.[index]))
  const setFace = (index: number, image: unknown): void =>
    setSky({ ...lookOf(sky), faces: faces.map((face, at) => (at === index ? pathOf(image) : face)) })
  return SIDES.map((side, index) => (
    <div key={side} role="group" aria-label={`Sky ${side}`}>
      <TextureParamRow name={<span>Sky {side}</span>} value={faces[index]} onChange={(image) => setFace(index, image)} />
    </div>
  ))
}

/** The sky of a 3D scene (issue #481): what it comes from and, with one, its images, its turn and how bright it is. */
export function SkyOptions({ sky, setSky }: { sky: SceneSkyJson | undefined; setSky: (next: SceneSkyJson | undefined) => void }) {
  const shown = kindOf(sky)
  const { rotation, intensity } = lookOf(sky)
  const setKind = (value: string): void => setSky(newSky(KINDS.find(({ kind }) => kind === value)?.kind ?? 'none', sky))
  return (
    <>
      <label className="ed-row">
        <span>Sky</span>
        <select aria-label="Sky" value={shown} onChange={(e) => setKind(e.target.value)}>
          {KINDS.map(({ kind, label }) => <option key={kind} value={kind}>{label}</option>)}
        </select>
      </label>
      <div className="ed-hint">What shows where nothing is drawn: one image twice as wide as tall, or the six square images of a cube map, all of one size</div>
      {sky && (
        <>
          {shown === 'cube' ? <CubeMapImages sky={sky} setSky={setSky} /> : <EquirectangularImage sky={sky} setSky={setSky} />}
          <NumberRow label="Sky rotation" value={rotation} step={5} onValue={(next) => setSky({ ...sky, rotation: next })} />
          <NumberRow label="Sky intensity" value={intensity} min={0} max={4} step={0.05} onValue={(next) => setSky({ ...sky, intensity: next })} />
        </>
      )}
    </>
  )
}
