// Behavior sources for the read-only Scripts view, keyed by componentName.
// Imported relatively: @waica/behaviors only exports its index, so a deep
// '@waica/behaviors/src/*.ts?raw' import would not resolve through the
// package exports map. Vite bundles ?raw sources at build time.
import chaser from '../../../behaviors/src/chaser.ts?raw'
import collectible from '../../../behaviors/src/collectible.ts?raw'
import colliderCentre from '../../../behaviors/src/collider-centre.ts?raw'
import dialogue from '../../../behaviors/src/dialogue.ts?raw'
import door from '../../../behaviors/src/door.ts?raw'
import doorReach from '../../../behaviors/src/door-reach.ts?raw'
import facing from '../../../behaviors/src/facing.ts?raw'
import hazard from '../../../behaviors/src/hazard.ts?raw'
import gridMotor from '../../../behaviors/src/grid-motor.ts?raw'
import health from '../../../behaviors/src/health.ts?raw'
import isoMotor from '../../../behaviors/src/iso-motor.ts?raw'
import lifetime from '../../../behaviors/src/lifetime.ts?raw'
import meleeAttack from '../../../behaviors/src/melee-attack.ts?raw'
import movingPlatform from '../../../behaviors/src/moving-platform.ts?raw'
import outOfBounds from '../../../behaviors/src/out-of-bounds.ts?raw'
import patrol from '../../../behaviors/src/patrol.ts?raw'
import platformerMotor from '../../../behaviors/src/platformer-motor.ts?raw'
import projectile from '../../../behaviors/src/projectile.ts?raw'
import respawnable from '../../../behaviors/src/respawnable.ts?raw'
import shooter from '../../../behaviors/src/shooter.ts?raw'
import aim from '../../../behaviors/src/aim.ts?raw'
import spawner from '../../../behaviors/src/spawner.ts?raw'
import topdownMotor from '../../../behaviors/src/topdown-motor.ts?raw'
import stateMachine from '../../../engine/src/state/state-machine.ts?raw'

export interface ScriptSource {
  file: string
  source: string
}

export interface SharedSource {
  file: string
  source: string
}

const GRID_MOTOR: SharedSource = { file: 'grid-motor.ts', source: gridMotor }
const FACING: SharedSource = { file: 'facing.ts', source: facing }
// A 3D entity's Collider centre, shared by MeleeAttack, door-reach and the aim helpers (issue #201).
const COLLIDER_CENTRE: SharedSource = { file: 'collider-centre.ts', source: colliderCentre }
const DOOR_REACH: SharedSource = { file: 'door-reach.ts', source: doorReach }

// Where shots point and leave from, shared by Projectile and Shooter (issue #201).
const AIM: SharedSource = { file: 'aim.ts', source: aim }

/** Escapes a literal for use inside a RegExp source. */
function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Inlines the shared modules a component imports relatively, so the view
 * shows what the code does instead of a dangling './x.js' import. A shared
 * module's own imports of the others go too: list a module after those it
 * imports.
 */
export function inlineShared(file: string, source: string, shared: SharedSource[]): string {
  const imports = shared.map(({ file: shown }) => {
    const specifier = escapeRegExp(shown.replace(/\.ts$/, '.js'))
    return new RegExp(`^import \\{[^}]*\\} from '\\./${specifier}'\\n`, 'm')
  })
  const withoutShared = (text: string): string => imports.reduce((stripped, pattern) => stripped.replace(pattern, ''), text)
  const parts = shared.flatMap((module) => [`// Shared implementation: ${module.file}`, withoutShared(module.source).trimEnd()])
  return [...parts, `// Component implementation: ${file}`, withoutShared(source)].join('\n\n')
}

export const SCRIPT_SOURCES: Record<string, ScriptSource> = {
  Chaser: { file: 'chaser.ts', source: chaser },
  Collectible: { file: 'collectible.ts', source: collectible },
  Dialogue: { file: 'dialogue.ts', source: dialogue },
  Door: { file: 'door.ts', source: inlineShared('door.ts', door, [COLLIDER_CENTRE, DOOR_REACH]) },
  GridMotor: { file: 'grid-motor.ts', source: gridMotor },
  Hazard: { file: 'hazard.ts', source: hazard },
  Health: { file: 'health.ts', source: health },
  IsoMotor: {
    file: 'iso-motor.ts',
    source: inlineShared('iso-motor.ts', isoMotor, [GRID_MOTOR, FACING]),
  },
  Lifetime: { file: 'lifetime.ts', source: lifetime },
  MeleeAttack: {
    file: 'melee-attack.ts',
    source: inlineShared('melee-attack.ts', meleeAttack, [COLLIDER_CENTRE, FACING]),
  },
  MovingPlatform: { file: 'moving-platform.ts', source: movingPlatform },
  OutOfBounds: { file: 'out-of-bounds.ts', source: outOfBounds },
  Patrol: { file: 'patrol.ts', source: inlineShared('patrol.ts', patrol, [FACING]) },
  PlatformerMotor: { file: 'platformer-motor.ts', source: platformerMotor },
  Projectile: { file: 'projectile.ts', source: inlineShared('projectile.ts', projectile, [COLLIDER_CENTRE, FACING, AIM]) },
  Respawnable: { file: 'respawnable.ts', source: respawnable },
  Shooter: { file: 'shooter.ts', source: inlineShared('shooter.ts', shooter, [COLLIDER_CENTRE, FACING, AIM]) },
  Spawner: { file: 'spawner.ts', source: spawner },
  StateMachine: { file: 'state-machine.ts', source: stateMachine },
  TopDownMotor: {
    file: 'topdown-motor.ts',
    source: inlineShared('topdown-motor.ts', topdownMotor, [GRID_MOTOR]),
  },
}

export function scriptSource(name: string): ScriptSource {
  return (
    SCRIPT_SOURCES[name] ?? {
      file: `${name}.ts`,
      source: `// The source of ${name} ships with @waica/behaviors.\n`,
    }
  )
}
