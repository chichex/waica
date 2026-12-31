// Writes packages/engine/fixtures/rig-draco.glb and rig-meshopt.glb: rig.glb
// (scripts/generate-rig-fixture.mjs) compressed with the two commands the
// engine's README gives, at the version it names (issue #477). npx downloads
// glTF Transform, so it needs the network; the repository does not depend on
// it and the tests read the committed files.
// Usage: node scripts/generate-compressed-rigs.mjs
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const GLTF_TRANSFORM = '@gltf-transform/cli@4.5.1'

const fixture = (name) => fileURLToPath(new URL(`../packages/engine/fixtures/${name}`, import.meta.url))

for (const method of ['draco', 'meshopt']) {
  execFileSync('npx', ['--yes', GLTF_TRANSFORM, method, fixture('rig.glb'), fixture(`rig-${method}.glb`)], { stdio: 'inherit' })
}
