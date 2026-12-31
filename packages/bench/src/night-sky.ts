// The sky of the night forest (issue #475; the sky of a scene, issue #481): stars and a moon over a dark blue, drawn by
// this script from a fixed seed, so it is the same picture every time and nobody else's.
import { seededRandom } from './forest-art.ts'
import { rgbPng } from './png-writer.ts'

type Vec3 = [number, number, number]

/** Equirectangular: twice as wide as tall. A pixel is about two of the benchmark's picture, at its 1080 lines. */
export const SKY_SIZE = { width: 4096, height: 2048 }
/** Where the moon is: where the light of the scene's Moon comes from. */
export const MOON_AT: Vec3 = [0.6, 1, 0.45]

const ZENITH: Vec3 = [5, 8, 20]
const HORIZON: Vec3 = [26, 36, 62]
/** Under the horizon, where the ground of a scene hides it. */
const BELOW: Vec3 = [8, 11, 18]
const MOON_COLOR: Vec3 = [226, 234, 255]
const STARS = 5000
/** The radius of the moon in pixels: about two degrees, four times the real one, as a drawn night has it. */
const MOON_RADIUS = 23

/** The pixel of the sky that a direction of the world looks at, as three reads an equirectangular image. */
export function skyPixel([x, y, z]: Vec3, { width, height } = SKY_SIZE): { x: number; y: number } {
  const length = Math.hypot(x, y, z)
  const u = Math.atan2(z, x) / (2 * Math.PI) + 0.5
  const v = Math.asin(y / length) / Math.PI + 0.5
  return { x: u * width, y: (1 - v) * height }
}

/** The colors of the sky with nothing in it, by row: darker towards the top. */
function emptySky({ width, height } = SKY_SIZE): Float32Array {
  const sky = new Float32Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    const up = Math.sin((0.5 - (y + 0.5) / height) * Math.PI)
    const color = up < 0 ? BELOW : HORIZON.map((low, channel) => low + ((ZENITH[channel] ?? 0) - low) * Math.sqrt(up))
    for (let x = 0; x < width; x++) sky.set(color, (y * width + x) * 3)
  }
  return sky
}

interface Glow {
  /** Its centre, in pixels. */
  readonly at: { x: number; y: number }
  /** How far it reaches up and down, in pixels. To the sides it reaches further the higher it is, as the image is stretched there. */
  readonly radius: number
  readonly color: Vec3
  /** How much of `color` a pixel takes, by its distance from the centre: 0 at the centre and 1 at the radius. */
  readonly strength: (distance: number) => number
}

/** Adds a glow to the sky, round as the camera sees it. */
function addGlow(sky: Float32Array, { at, radius, color, strength }: Glow, { width, height } = SKY_SIZE): void {
  const stretch = 1 / Math.max(0.05, Math.sin((at.y / height) * Math.PI))
  const reach = Math.ceil(radius * stretch)
  for (let y = Math.max(0, Math.floor(at.y - radius)); y <= Math.min(height - 1, Math.ceil(at.y + radius)); y++) {
    for (let column = Math.floor(at.x - reach); column <= Math.ceil(at.x + reach); column++) {
      const distance = Math.hypot((column + 0.5 - at.x) / stretch, y + 0.5 - at.y) / radius
      if (distance >= 1) continue
      // The image goes round: what leaves by one side comes in by the other.
      const pixel = (y * width + ((column % width) + width) % width) * 3
      for (const [channel, value] of color.entries()) sky[pixel + channel] = (sky[pixel + channel] ?? 0) + value * strength(distance)
    }
  }
}

function addStars(sky: Float32Array): void {
  const random = seededRandom(7)
  for (let star = 0; star < STARS; star++) {
    // Evenly over the half of the sphere that is above the ground.
    const [up, turn] = [random(0.02, 1), random(0, 2 * Math.PI)]
    const flat = Math.sqrt(1 - up * up)
    const bright = random(0, 1) ** 4
    const warm = random(-1, 1)
    addGlow(sky, {
      at: skyPixel([flat * Math.cos(turn), up, flat * Math.sin(turn)]),
      radius: 0.8 + bright * 1.4,
      color: [200 + 40 * warm, 205, 200 - 40 * warm],
      strength: (distance) => (0.25 + 0.75 * bright) * (1 - distance * distance),
    })
  }
}

function addMoon(sky: Float32Array): void {
  const at = skyPixel(MOON_AT)
  // Its halo first, faint and wide; then its disc, with a soft edge.
  addGlow(sky, { at, radius: MOON_RADIUS * 6, color: MOON_COLOR, strength: (distance) => 0.12 * (1 - distance) ** 2 })
  addGlow(sky, { at, radius: MOON_RADIUS, color: MOON_COLOR, strength: (distance) => Math.min(1, (1 - distance) * 8) })
}

/** The colors of the night sky, three bytes for each pixel, row by row from the top. */
export function nightSkyPixels(): Uint8Array {
  const sky = emptySky()
  addStars(sky)
  addMoon(sky)
  return Uint8Array.from(sky, (value) => Math.min(255, Math.round(value)))
}

/** The file of the night sky: night-forest/src/art/night-sky.png. */
export const nightSkyPng = (): Uint8Array => rgbPng(SKY_SIZE.width, SKY_SIZE.height, nightSkyPixels())
