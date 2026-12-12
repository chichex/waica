import type { ProjectFS } from '../fs/project-fs'
import { BUILT_IN_ARCHETYPE_IDS, isBuiltInArchetypePackage, resolveArchetype, type ArchetypeManifest } from '../project/archetype'
import type { GameSettings } from '../project/game'
import { loadPackageArchetype, type PackageArchetypeDeps } from '../project/package-archetype'
import { trustArchetypePackage } from './archetype-trust'
import * as playRunner from './play-runner'

/** How the editor itself runs a package: its modules through the play runner's shims, its art as object URLs, trust asked of the person. */
export function editorPackageDeps(): PackageArchetypeDeps {
  return {
    runner: {
      createModule: playRunner.createPackageModule,
      execute: playRunner.execute,
      assetUrl: (bytes, type) => URL.createObjectURL(new Blob([bytes], { type })),
    },
    trust: (request) => trustArchetypePackage(request),
    builtInIds: BUILT_IN_ARCHETYPE_IDS,
  }
}

/**
 * The archetype of the Project `fs` opened, as src/game.json names it: a
 * shipped one by id, or the one from the package it names as
 * `archetypePackage` (ADR 0051), loaded from the Project's own install.
 * Rejects with the reason when there is none to open the Project with.
 */
export async function loadProjectArchetype(
  fs: ProjectFS,
  game: Pick<GameSettings, 'archetype' | 'archetypePackage'>,
  deps: () => PackageArchetypeDeps = editorPackageDeps,
): Promise<ArchetypeManifest> {
  const packageName = game.archetypePackage
  if (packageName === undefined || isBuiltInArchetypePackage(packageName)) return resolveArchetype(game.archetype)
  return loadPackageArchetype(fs, { packageName, archetypeId: game.archetype }, deps())
}
