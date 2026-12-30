import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import {
  access,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { libraryVersions, publishedManifest, readLibraryManifests } from './published-manifest.mjs'
import { runRuntimeE2e } from './runtime-e2e.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const requireFromMcp = createRequire(join(root, 'packages/mcp/package.json'))
const { Client } = requireFromMcp('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = requireFromMcp('@modelcontextprotocol/sdk/client/stdio.js')
const sandbox = await mkdtemp(join(tmpdir(), 'waica-dist-'))
const nodeModules = join(sandbox, 'node_modules')
// @waica/mcp is absent on purpose: it is not published on its own, it ships
// inside @waica/cli. Its dist is checked in place and then exercised
// through the packed CLI. The published libraries stay here because the CLI
// vendors exactly these published shapes next to the bundled server.
const packages = [
  { directory: 'engine', name: '@waica/engine', entry: 'index.js' },
  { directory: 'behaviors', name: '@waica/behaviors', entry: 'index.js' },
  { directory: 'archetype-platformer', name: '@waica/archetype-platformer', entry: 'index.js' },
  { directory: 'archetype-topdown', name: '@waica/archetype-topdown', entry: 'index.js' },
  { directory: 'archetype-isometric', name: '@waica/archetype-isometric', entry: 'index.js' },
  { directory: 'archetype-third-person', name: '@waica/archetype-third-person', entry: 'index.js' },
  { directory: 'cli', name: '@waica/cli', entry: 'cli.js', bundled: ['editor', 'mcp'] },
]
const vendoredLibraries = [
  '@waica/engine',
  '@waica/behaviors',
  '@waica/archetype-platformer',
  '@waica/archetype-topdown',
  '@waica/archetype-isometric',
  '@waica/archetype-third-person',
]

/** The third-person archetype's assets/ cap (issue #181 CA-24): its glbs and attribution, packed. */
const THIRD_PERSON_ASSETS_CAP = 3_145_728

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    ...options,
  })
  if (result.error) {
    throw new Error(`Could not spawn ${command}: ${result.error.message}`, {
      cause: result.error,
    })
  }
  if (result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n')
    const outcome = result.signal ? `signal ${result.signal}` : `exit ${result.status}`
    throw new Error(`${command} ${args.join(' ')} failed (${outcome})\n${output}`)
  }
  return result
}

async function filesBelow(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name)
      return entry.isDirectory() ? filesBelow(path) : [path]
    }),
  )
  return files.flat()
}

async function symbolicLinksBelow(directory) {
  const links = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = join(directory, entry.name)
    const info = await lstat(target)
    if (info.isSymbolicLink()) links.push(target)
    else if (info.isDirectory()) links.push(...(await symbolicLinksBelow(target)))
  }
  return links
}

/** Directories the build copies in wholesale rather than compiles from src. */
function outsideBundledTrees(distRoot, bundled) {
  return (path) =>
    !bundled.some((directory) => path.startsWith(`${join(distRoot, directory)}${sep}`))
}

async function assertDistMatchesSource(packageRoot, packageName, bundled = []) {
  const sourceRoot = join(packageRoot, 'src')
  const distRoot = join(packageRoot, 'dist')
  const expected = (await filesBelow(sourceRoot))
    .filter(
      (path) =>
        path.endsWith('.ts') &&
        !path.endsWith('.test.ts') &&
        !path.endsWith('.d.ts') &&
        // Mirrors the builds' own `src/**/test-*.ts` exclusion: match the file
        // name, not the path, so a helper nested in a subdirectory
        // (src/audio/test-helpers.ts) is recognised as unpublished too.
        !relative(sourceRoot, path).split(sep).at(-1).startsWith('test-'),
    )
    .map((path) => relative(sourceRoot, path).replace(/\.ts$/, '.js'))
    .sort()
  const actual = (await filesBelow(distRoot))
    .filter((path) => path.endsWith('.js'))
    .filter(outsideBundledTrees(distRoot, bundled))
    .map((path) => relative(distRoot, path))
    .sort()

  assert.deepEqual(actual, expected, `${packageName} dist contains missing or stale JavaScript files`)
}

async function assertExplicitRelativeImports(packageRoot, packageName, bundled = []) {
  const distRoot = join(packageRoot, 'dist')
  for (const file of (await filesBelow(distRoot)).filter(outsideBundledTrees(distRoot, bundled))) {
    if (!file.endsWith('.js')) continue
    const source = await readFile(file, 'utf8')
    for (const match of source.matchAll(
      /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.{1,2}\/[^"']+)["']/g,
    )) {
      const specifier = match[1]
      const path = specifier.split(/[?#]/, 1)[0]
      assert.ok(
        extname(path),
        `${packageName}/${relative(join(packageRoot, 'dist'), file)} has extensionless import ${specifier}`,
      )
    }
  }
}

/**
 * A packed package's public declarations: its index.d.ts and every module it
 * re-exports whole, followed through each level of `export * from` (the
 * engine's area barrels, issue #341, and theirs), so a check on a name finds
 * it wherever the index re-exports it from. `export * as` namespaces and
 * bare specifiers (three) are not followed.
 */
async function packedPublicDeclarations(distRoot) {
  const texts = []
  const seen = new Set()
  const pending = [join(distRoot, 'index.d.ts')]
  while (pending.length > 0) {
    const file = pending.pop()
    if (seen.has(file)) continue
    seen.add(file)
    const text = await readFile(file, 'utf8')
    texts.push(text)
    for (const [, specifier] of text.matchAll(/^export \* from ['"](\.{1,2}\/[^'"]+)\.js['"];?$/gm)) {
      pending.push(join(dirname(file), `${specifier}.d.ts`))
    }
  }
  return texts.join('\n')
}

async function findPackageRoot(entry, expectedName) {
  let directory = dirname(entry)
  while (true) {
    try {
      const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))
      if (manifest.name === expectedName) return directory
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    const parent = dirname(directory)
    if (parent === directory) throw new Error(`Could not locate installed package ${expectedName}`)
    directory = parent
  }
}

async function resolvedDependencyRoot(requireFromParent, dependency, optional) {
  try {
    let entry
    try {
      entry = requireFromParent.resolve(dependency)
    } catch {
      entry = requireFromParent.resolve(`${dependency}/package.json`)
    }
    return realpath(await findPackageRoot(entry, dependency))
  } catch (error) {
    if (optional && error?.code === 'MODULE_NOT_FOUND') return undefined
    throw error
  }
}

async function materializeExternalDependency(
  dependency,
  requireFromParent,
  destinationNodeModules,
  ancestors = new Set(),
  optional = false,
) {
  if (dependency.startsWith('@waica/')) return
  const source = await resolvedDependencyRoot(requireFromParent, dependency, optional)
  if (!source || ancestors.has(source)) return

  const destination = join(destinationNodeModules, ...dependency.split('/'))
  try {
    await access(destination)
    return
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }

  await mkdir(dirname(destination), { recursive: true })
  const sourceNodeModules = join(source, 'node_modules')
  await cp(source, destination, {
    recursive: true,
    dereference: true,
    filter: (candidate) =>
      candidate !== sourceNodeModules && !candidate.startsWith(`${sourceNodeModules}${sep}`),
  })

  const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'))
  const requireFromDependency = createRequire(join(source, 'package.json'))
  const nextAncestors = new Set([...ancestors, source])
  const nestedNodeModules = join(destination, 'node_modules')
  for (const child of Object.keys(manifest.dependencies ?? {}).sort()) {
    await materializeExternalDependency(
      child,
      requireFromDependency,
      nestedNodeModules,
      nextAncestors,
    )
  }
  for (const child of Object.keys(manifest.optionalDependencies ?? {}).sort()) {
    await materializeExternalDependency(
      child,
      requireFromDependency,
      nestedNodeModules,
      nextAncestors,
      true,
    )
  }
}

async function materializeExternalDependencies(pkg, manifest) {
  const requireFromPackage = createRequire(
    join(root, 'packages', pkg.directory, 'package.json'),
  )
  for (const dependency of Object.keys(manifest.dependencies ?? {}).sort()) {
    await materializeExternalDependency(dependency, requireFromPackage, nodeModules)
  }
}

/**
 * Rapier is a dynamic import (ADR 0028), so a bundler emits its wasm as one
 * separate async chunk for every bundle that includes the engine, 2D examples
 * too; what a 2D project must not do is load it. So in each built example:
 * exactly one chunk holds the wasm, and nothing index.html loads up front (its
 * scripts and modulepreloads) contains it. The entry chunk does name it: that
 * is the dynamic import(). The `src`/`href` regex assumes Vite's default
 * `base: '/'`, which every example uses.
 */
async function assertRapierStaysLazy() {
  for (const example of ['platformer', 'topdown', 'isometric', 'third-person']) {
    const distRoot = join(root, 'examples', example, 'dist')
    const scripts = (await filesBelow(distRoot)).filter((path) => path.endsWith('.js'))
    const holding = []
    for (const path of scripts) {
      if ((await readFile(path, 'utf8')).includes('rapier_wasm3d')) holding.push(relative(distRoot, path))
    }
    assert.equal(holding.length, 1, `examples/${example}/dist must hold the Rapier wasm in exactly one chunk, found ${holding.join(', ') || 'none'}`)
    const html = await readFile(join(distRoot, 'index.html'), 'utf8')
    const loadedUpFront = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((match) => match[1])
    assert.ok(loadedUpFront.length > 0, `examples/${example}/dist/index.html loads no script`)
    assert.ok(!loadedUpFront.includes(holding[0]), `examples/${example} loads its Rapier chunk up front`)
  }
}

/**
 * The editor's DEV-only e2e hook (issue #173 inference 19) never ships: a
 * production build drops every `import.meta.env.DEV` path, so neither the
 * built editor nor the copy the CLI bundles names `__waicaEditor`.
 */
async function assertEditorDropsDevHook() {
  for (const distRoot of [join(root, 'packages/editor/dist'), join(root, 'packages/cli/dist/editor')]) {
    const scripts = (await filesBelow(distRoot)).filter((path) => path.endsWith('.js'))
    assert.ok(scripts.length > 0, `${relative(root, distRoot)} holds no script`)
    const holding = []
    for (const path of scripts) {
      if ((await readFile(path, 'utf8')).includes('__waicaEditor')) holding.push(relative(root, path))
    }
    assert.deepEqual(holding, [], `the built editor must not carry the DEV hook window.__waicaEditor; found it in ${holding.join(', ')}`)
  }
}

try {
  await assertRapierStaysLazy()
  await assertEditorDropsDevHook()
  await mkdir(join(nodeModules, '@waica'), { recursive: true })
  const packedManifests = new Map()

  for (const pkg of packages) {
    const packageRoot = join(root, 'packages', pkg.directory)
    const distEntry = join(packageRoot, 'dist', pkg.entry)
    await access(distEntry).catch(() => {
      throw new Error(`Missing ${distEntry}; run pnpm build before scripts/test-dist.mjs`)
    })
    await assertDistMatchesSource(packageRoot, pkg.name, pkg.bundled)

    const archive = join(sandbox, `${pkg.directory}.tgz`)
    run('pnpm', ['pack', '--out', archive], { cwd: packageRoot })

    const destination = join(nodeModules, ...pkg.name.split('/'))
    await mkdir(destination, { recursive: true })
    run('tar', ['-xzf', archive, '--strip-components=1', '-C', destination])
    await assertExplicitRelativeImports(destination, pkg.name, pkg.bundled)
    packedManifests.set(
      pkg.name,
      JSON.parse(await readFile(join(destination, 'package.json'), 'utf8')),
    )
  }

  // CI publishes the libraries with `npm publish`, which needs the manifest
  // lowered by scripts/prepare-publish.mjs because it does not understand
  // `workspace:^` or publishConfig. `pnpm pack` above did that lowering for
  // real, so the two must agree on everything a consumer resolves against —
  // otherwise the registry gets a package this suite never actually tested.
  const libraryManifests = readLibraryManifests()
  const libraryVersionMap = libraryVersions(libraryManifests)
  for (const { source } of libraryManifests) {
    const lowered = publishedManifest(source, libraryVersionMap)
    const packed = packedManifests.get(source.name)
    for (const field of ['name', 'version', 'type', 'files', 'exports', 'dependencies']) {
      assert.deepEqual(
        lowered[field],
        packed[field],
        `prepare-publish.mjs and pnpm pack disagree on ${source.name} ${field}`,
      )
    }
  }

  const packedEngineReadme = join(nodeModules, '@waica/engine/README.md')
  await access(packedEngineReadme)
  assert.match(
    await readFile(packedEngineReadme, 'utf8'),
    /updateAfter[\s\S]*Unicode code-unit[\s\S]*fail closed/i,
    'the packed engine must include its component update contract README',
  )
  const packedEngineTypes = await packedPublicDeclarations(join(nodeModules, '@waica/engine/dist'))
  assert.match(packedEngineTypes, /resolveComponentUpdateSchedule/)
  assert.match(packedEngineTypes, /ComponentUpdateScheduleResult/)
  assert.match(packedEngineTypes, /ComponentUpdateScheduleIssue/)
  assert.match(packedEngineTypes, /ParticleEmitter/)
  // Issue #78 (CA-17): lighting and Post Effects are public, typed and documented.
  for (const name of ['Light', 'GameLighting', 'GamePost', 'EMISSIVE_LAYER', 'sceneRenderIssues', 'lightMapValue', 'SceneLightingJson', 'ScenePostJson']) {
    assert.match(packedEngineTypes, new RegExp(`\\b${name}\\b`), `the packed engine types must export ${name}`)
  }
  assert.match(
    await readFile(packedEngineReadme, 'utf8'),
    /## Lighting and Post Effects/,
    'the packed engine README must document lighting and Post Effects',
  )

  const platformerSource = JSON.parse(
    await readFile(join(root, 'packages/archetype-platformer/package.json'), 'utf8'),
  )
  const platformerPacked = packedManifests.get('@waica/archetype-platformer')
  const expectedManifestExport = {
    types: './dist/manifest.d.ts',
    default: './dist/manifest.js',
  }
  assert.deepEqual(
    platformerSource.publishConfig?.exports?.['./manifest'],
    expectedManifestExport,
    'publishConfig.exports must map ./manifest to the built manifest files',
  )
  assert.deepEqual(
    platformerPacked.exports?.['./manifest'],
    expectedManifestExport,
    'the packed package must expose the published ./manifest mapping',
  )
  await access(join(nodeModules, '@waica/archetype-platformer/dist/manifest.js'))
  await access(join(nodeModules, '@waica/archetype-platformer/dist/manifest.d.ts'))

  const topdownSource = JSON.parse(
    await readFile(join(root, 'packages/archetype-topdown/package.json'), 'utf8'),
  )
  const topdownPacked = packedManifests.get('@waica/archetype-topdown')
  assert.deepEqual(
    topdownSource.publishConfig?.exports?.['./manifest'],
    expectedManifestExport,
    'topdown publishConfig.exports must map ./manifest to the built manifest files',
  )
  assert.deepEqual(
    topdownPacked.exports?.['./manifest'],
    expectedManifestExport,
    'the packed topdown package must expose the published ./manifest mapping',
  )
  await access(join(nodeModules, '@waica/archetype-topdown/dist/manifest.js'))
  await access(join(nodeModules, '@waica/archetype-topdown/dist/manifest.d.ts'))

  const isometricSource = JSON.parse(
    await readFile(join(root, 'packages/archetype-isometric/package.json'), 'utf8'),
  )
  const isometricPacked = packedManifests.get('@waica/archetype-isometric')
  assert.deepEqual(
    isometricSource.publishConfig?.exports?.['./manifest'],
    expectedManifestExport,
    'isometric publishConfig.exports must map ./manifest to the built manifest files',
  )
  assert.deepEqual(
    isometricPacked.exports?.['./manifest'],
    expectedManifestExport,
    'the packed isometric package must expose the published ./manifest mapping',
  )
  await access(join(nodeModules, '@waica/archetype-isometric/dist/manifest.js'))
  await access(join(nodeModules, '@waica/archetype-isometric/dist/manifest.d.ts'))

  const thirdPersonSource = JSON.parse(
    await readFile(join(root, 'packages/archetype-third-person/package.json'), 'utf8'),
  )
  const thirdPersonPacked = packedManifests.get('@waica/archetype-third-person')
  assert.deepEqual(
    thirdPersonSource.publishConfig?.exports?.['./manifest'],
    expectedManifestExport,
    'third-person publishConfig.exports must map ./manifest to the built manifest files',
  )
  assert.deepEqual(
    thirdPersonPacked.exports?.['./manifest'],
    expectedManifestExport,
    'the packed third-person package must expose the published ./manifest mapping',
  )
  await access(join(nodeModules, '@waica/archetype-third-person/dist/manifest.js'))
  await access(join(nodeModules, '@waica/archetype-third-person/dist/manifest.d.ts'))
  const thirdPersonAssets = join(nodeModules, '@waica/archetype-third-person/assets')
  const assetBytes = (await Promise.all((await readdir(thirdPersonAssets)).map(async (file) => (await stat(join(thirdPersonAssets, file))).size)))
    .reduce((sum, size) => sum + size, 0)
  assert.ok(
    assetBytes <= THIRD_PERSON_ASSETS_CAP,
    `the packed third-person assets/ must stay within ${THIRD_PERSON_ASSETS_CAP} bytes; it holds ${assetBytes}`,
  )

  // The server is never packed on its own, so its dist is verified where it is
  // built; the packed CLI below then runs that same dist, copied.
  const mcpRoot = join(root, 'packages/mcp')
  await assertDistMatchesSource(mcpRoot, '@waica/mcp')
  await assertExplicitRelativeImports(mcpRoot, '@waica/mcp')
  await access(join(mcpRoot, 'dist/project-component-runner.js'))
  await assert.rejects(
    access(join(mcpRoot, 'dist/native-import.cjs')),
    'the obsolete in-process native importer must not ship',
  )
  const mcpSource = JSON.parse(await readFile(join(mcpRoot, 'package.json'), 'utf8'))
  assert.equal(mcpSource.private, true, '@waica/mcp must stay unpublished: it ships inside the CLI')
  assert.equal(mcpSource.publishConfig, undefined, '@waica/mcp must carry no publish settings')

  const cliSource = JSON.parse(await readFile(join(root, 'packages/cli/package.json'), 'utf8'))
  const cliPacked = packedManifests.get('@waica/cli')
  // One bin, so `npx @waica/cli` resolves it without needing a bin named
  // after the package — see the npx note in packages/cli/src/package.test.ts.
  assert.deepEqual(cliSource.bin, { waica: 'dist/cli.js' })
  assert.deepEqual(cliPacked.bin, cliSource.bin)
  assert.deepEqual(cliPacked.files, ['dist', 'assets'])
  assert.deepEqual(cliPacked.engines, { node: '>=22.18' })
  assert.equal(cliPacked.exports, undefined, '@waica/cli must stay pure-bin')
  assert.deepEqual(
    Object.keys(cliPacked.dependencies ?? {}).sort(),
    [
      '@dimforge/rapier3d-deterministic-compat',
      '@electron/packager',
      '@modelcontextprotocol/sdk',
      'playwright-core',
      'png2icons',
      'three',
      'yazl',
    ],
    'the published CLI must declare exactly the runtime deps its bundled server and `waica export desktop` load',
  )

  const packedCliRoot = join(nodeModules, '@waica/cli')
  const packedCli = join(packedCliRoot, 'dist/cli.js')
  assert.ok((await readFile(packedCli, 'utf8')).startsWith('#!/usr/bin/env node\n'))
  await access(join(packedCliRoot, 'dist/editor/index.html'))
  await access(join(packedCliRoot, 'dist/mcp/stdio.js'))
  await access(join(packedCliRoot, 'dist/mcp/project-component-runner.js'))
  await assert.rejects(
    access(join(packedCliRoot, 'dist/mcp/native-import.cjs')),
    'the packed CLI must not retain the obsolete in-process native importer',
  )
  // Issue #200: `waica export desktop` stages the compiled shell and, without a project icon, waica's own.
  for (const file of ['main.js', 'shell.js', 'app-protocol.js', 'window-options.js', 'desktop-bridge.js', 'steam.js', 'window-guards.js', 'save-folder.js']) {
    await access(join(packedCliRoot, 'dist/export-desktop/shell', file))
  }
  for (const format of ['png', 'ico', 'icns']) await access(join(packedCliRoot, 'assets', `icon.${format}`))
  assert.deepEqual(
    JSON.parse(await readFile(join(packedCliRoot, 'dist/export-desktop/electron-version.json'), 'utf8')),
    { devDependencies: { electron: cliSource.devDependencies.electron } },
    'the packed CLI must carry the exact Electron version it exports with',
  )
  await access(join(packedCliRoot, 'dist/mcp/template/package.json.tpl'))
  await access(join(packedCliRoot, 'dist/mcp/template/src/main.ts'))
  for (const module of [
    'runtime-browser.js',
    'runtime-dev-server.js',
    'runtime-preflight.js',
    'runtime-service.js',
    'runtime-session-manager.js',
  ]) {
    await access(join(packedCliRoot, 'dist/mcp', module))
  }
  await assert.rejects(
    access(join(packedCliRoot, 'dist/mcp/node_modules/playwright-core')),
    'playwright-core must be supplied by normal CLI installation, not copied into the MCP bundle',
  )

  // These vendored copies are the bundled fallback for projects without their
  // own node_modules. They must carry published exports — the checkout's point
  // at TypeScript source, which plain Node refuses to load.
  for (const name of vendoredLibraries) {
    const vendorRoot = join(packedCliRoot, 'dist/mcp/node_modules', ...name.split('/'))
    const vendored = JSON.parse(await readFile(join(vendorRoot, 'package.json'), 'utf8'))
    const published = packedManifests.get(name)
    assert.deepEqual(
      vendored.exports,
      published.exports,
      `${name} must be vendored with its published exports`,
    )
    assert.equal(vendored.version, published.version, `${name} must be vendored at its real version`)
    assert.equal(vendored.publishConfig, undefined)
    for (const file of published.files) await access(join(vendorRoot, file))
  }
  await access(
    join(packedCliRoot, 'dist/mcp/node_modules/@waica/archetype-platformer/assets/waica-dog.png'),
  )
  await access(
    join(packedCliRoot, 'dist/mcp/node_modules/@waica/archetype-topdown/assets/waica-hero.png'),
  )
  await access(
    join(packedCliRoot, 'dist/mcp/node_modules/@waica/archetype-isometric/assets/waica-iso-hero.png'),
  )
  await access(
    join(packedCliRoot, 'dist/mcp/node_modules/@waica/archetype-third-person/assets/knight.glb'),
  )

  for (const pkg of packages) {
    await materializeExternalDependencies(pkg, packedManifests.get(pkg.name))
  }
  assert.deepEqual(
    (await symbolicLinksBelow(nodeModules)).map((file) => relative(sandbox, file)),
    [],
    'the packed dependency graph must not contain symlinks that can escape the sandbox',
  )
  await access(join(nodeModules, 'playwright-core/package.json'))
  await assert.rejects(
    access(join(nodeModules, 'playwright-core/.local-browsers')),
    'playwright-core must not materialize a downloaded browser',
  )

  const probe = join(sandbox, 'probe.mjs')
  await writeFile(
    probe,
    [
      "const enginePackage = await import('@waica/engine')",
      "if (typeof enginePackage.resolveComponentUpdateSchedule !== 'function') throw new Error('engine root has no schedule resolver')",
      "if (enginePackage.ParticleEmitter?.componentName !== 'ParticleEmitter') throw new Error('engine root has no ParticleEmitter')",
      "if (enginePackage.Light?.componentName !== 'Light') throw new Error('engine root has no Light')",
      "if (enginePackage.sceneRenderIssues({ lighting: { ambient: { intensity: 2 } } }).length !== 1) throw new Error('engine root does not range-check render.lighting')",
      "if (typeof enginePackage.THREE?.WebGPURenderer !== 'function') throw new Error('engine THREE is not the three/webgpu build')",
      "if (enginePackage.THREE.WebGLRenderer !== undefined) throw new Error('engine THREE still exposes WebGLRenderer')",
      "class PackedProducer extends enginePackage.Component { static componentName = 'PackedProducer'; onUpdate() {} }",
      "class PackedConsumer extends enginePackage.Component { static componentName = 'PackedConsumer'; static updateAfter = ['PackedProducer']; onUpdate() {} }",
      "const packedSchedule = enginePackage.resolveComponentUpdateSchedule(['PackedConsumer', 'PackedProducer'], { PackedConsumer, PackedProducer })",
      "if (!packedSchedule.ok || packedSchedule.order.join(',') !== 'PackedProducer,PackedConsumer') throw new Error('packed engine resolver contract failed')",
      "await import('@waica/behaviors')",
      "const rootPackage = await import('@waica/archetype-platformer')",
      "const nodePackage = await import('@waica/archetype-platformer/manifest')",
      "if (rootPackage.ARCHETYPE?.id !== 'platformer') throw new Error('invalid root manifest')",
      "if (nodePackage.ARCHETYPE?.id !== 'platformer') throw new Error('invalid Node-safe manifest')",
      "if ('artUrls' in nodePackage.ARCHETYPE) throw new Error('Node-safe manifest contains browser art URLs')",
      "if (nodePackage.ARCHETYPE.registry.resolveAsset?.('waica:dog') !== 'assets/waica-dog.png') throw new Error('Node-safe registry cannot resolve package assets')",
      "if (rootPackage.ARCHETYPE.registry.components.ParticleEmitter?.componentName !== 'ParticleEmitter' || nodePackage.ARCHETYPE.registry.components.ParticleEmitter?.componentName !== 'ParticleEmitter') throw new Error('platformer package has no ParticleEmitter')",
      "const topdownRoot = await import('@waica/archetype-topdown')",
      "const topdownNode = await import('@waica/archetype-topdown/manifest')",
      "if (topdownRoot.ARCHETYPE?.id !== 'topdown') throw new Error('invalid topdown root manifest')",
      "if (topdownNode.ARCHETYPE?.id !== 'topdown') throw new Error('invalid topdown Node-safe manifest')",
      "if ('artUrls' in topdownNode.ARCHETYPE) throw new Error('topdown Node-safe manifest contains browser art URLs')",
      "if (!topdownNode.ARCHETYPE.animation) throw new Error('topdown Node-safe manifest lost its animation contract')",
      "if (topdownNode.ARCHETYPE.registry.resolveAsset?.('waica:hero') !== 'assets/waica-hero.png') throw new Error('topdown Node-safe registry cannot resolve package assets')",
      "if (topdownRoot.ARCHETYPE.registry.components.ParticleEmitter?.componentName !== 'ParticleEmitter' || topdownNode.ARCHETYPE.registry.components.ParticleEmitter?.componentName !== 'ParticleEmitter') throw new Error('topdown package has no ParticleEmitter')",
      "const isometricRoot = await import('@waica/archetype-isometric')",
      "const isometricNode = await import('@waica/archetype-isometric/manifest')",
      "if (isometricRoot.ARCHETYPE?.id !== 'isometric') throw new Error('invalid isometric root manifest')",
      "if (isometricNode.ARCHETYPE?.id !== 'isometric') throw new Error('invalid isometric Node-safe manifest')",
      "if ('artUrls' in isometricNode.ARCHETYPE) throw new Error('isometric Node-safe manifest contains browser art URLs')",
      "if (isometricNode.ARCHETYPE.animation?.directions.length !== 8) throw new Error('isometric manifest lost its eight directions')",
      "if (isometricNode.ARCHETYPE.animation.fallbacks?.w?.dir !== 'e' || !isometricNode.ARCHETYPE.animation.fallbacks.w.flip) throw new Error('isometric w fallback is invalid')",
      "if (isometricNode.ARCHETYPE.animation.fallbacks?.nw?.dir !== 'ne' || !isometricNode.ARCHETYPE.animation.fallbacks.nw.flip) throw new Error('isometric nw fallback is invalid')",
      "if (isometricNode.ARCHETYPE.animation.fallbacks?.sw?.dir !== 'se' || !isometricNode.ARCHETYPE.animation.fallbacks.sw.flip) throw new Error('isometric sw fallback is invalid')",
      "if (isometricNode.ARCHETYPE.registry.resolveAsset?.('waica:iso-hero') !== 'assets/waica-iso-hero.png') throw new Error('isometric Node-safe registry cannot resolve package assets')",
      "if (isometricRoot.ARCHETYPE.registry.components.ParticleEmitter?.componentName !== 'ParticleEmitter' || isometricNode.ARCHETYPE.registry.components.ParticleEmitter?.componentName !== 'ParticleEmitter') throw new Error('isometric package has no ParticleEmitter')",
      "if (isometricRoot.ARCHETYPE.registry.components.Light?.componentName !== 'Light' || !isometricNode.ARCHETYPE.extraScenes.dungeon) throw new Error('isometric package has no Light or no dungeon')",
      "const thirdPersonRoot = await import('@waica/archetype-third-person')",
      "const thirdPersonNode = await import('@waica/archetype-third-person/manifest')",
      "if (thirdPersonRoot.ARCHETYPE?.id !== 'third-person' || thirdPersonNode.ARCHETYPE?.id !== 'third-person') throw new Error('invalid third-person manifests')",
      "if ('artUrls' in thirdPersonNode.ARCHETYPE) throw new Error('third-person Node-safe manifest contains browser art URLs')",
      "if (thirdPersonNode.ARCHETYPE.registry.resolveAsset?.('waica:tp-knight') !== 'assets/knight.glb') throw new Error('third-person Node-safe registry cannot resolve package assets')",
      "if (thirdPersonNode.ARCHETYPE.scene.render?.space !== '3d' || thirdPersonNode.ARCHETYPE.scene.camera?.follow !== 'Player') throw new Error('third-person demo is not a following 3D scene')",
    ].join('\n'),
  )
  run(process.execPath, [probe], { cwd: sandbox })

  // The README's pre-publish command runs this checkout's built CLI directly,
  // where workspace package exports still point at TypeScript source. Exercise
  // that exact path — `waica mcp`, not the packed copy — then prove
  // project-first tools survive workspace links.
  const sourceTarget = join(sandbox, 'source-stdio-game')
  const projectOwnedTarget = join(sandbox, 'project-owned-stdio-game')
  const sourceClient = new Client({ name: 'waica-source-dist-smoke', version: '1.0.0' })
  const sourceTransport = new StdioClientTransport({
    command: process.execPath,
    args: [join(root, 'packages/cli/dist/cli.js'), 'mcp'],
    cwd: root,
    stderr: 'pipe',
  })
  let sourceStderr = ''
  sourceTransport.stderr?.on('data', (chunk) => {
    sourceStderr += chunk.toString()
  })
  try {
    await sourceClient.connect(sourceTransport, { timeout: 10_000 })
    const created = await sourceClient.callTool(
      {
        name: 'create_project',
        arguments: { project_path: sourceTarget, start: 'blank' },
      },
      undefined,
      { timeout: 10_000 },
    )
    assert.ok(!('toolResult' in created), 'source create_project unexpectedly became a task')
    assert.equal(
      created.isError,
      undefined,
      `source create_project failed: ${JSON.stringify(created)} ${sourceStderr}`,
    )

    await mkdir(join(sourceTarget, 'node_modules/@waica'), { recursive: true })
    for (const directory of ['engine', 'behaviors', 'archetype-platformer', 'archetype-topdown', 'archetype-isometric', 'archetype-third-person']) {
      await symlink(
        join(root, 'packages', directory),
        join(sourceTarget, 'node_modules/@waica', directory),
        process.platform === 'win32' ? 'junction' : 'dir',
      )
    }
    const listed = await sourceClient.callTool(
      { name: 'list_components', arguments: { project_path: sourceTarget } },
      undefined,
      { timeout: 10_000 },
    )
    assert.ok(!('toolResult' in listed), 'source list_components unexpectedly became a task')
    assert.equal(listed.isError, undefined, `workspace-linked list_components failed: ${sourceStderr}`)

    const projectOwnedCreated = await sourceClient.callTool(
      {
        name: 'create_project',
        arguments: { project_path: projectOwnedTarget, start: 'blank' },
      },
      undefined,
      { timeout: 10_000 },
    )
    assert.ok(
      !('toolResult' in projectOwnedCreated),
      'project-owned create_project unexpectedly became a task',
    )
    assert.equal(projectOwnedCreated.isError, undefined, sourceStderr)
    await mkdir(join(projectOwnedTarget, 'node_modules/@waica'), { recursive: true })
    for (const dependency of [
      '@waica/engine',
      '@waica/behaviors',
      '@waica/archetype-platformer',
      'three',
    ]) {
      await cp(
        join(nodeModules, ...dependency.split('/')),
        join(projectOwnedTarget, 'node_modules', ...dependency.split('/')),
        { recursive: true, dereference: true },
      )
    }
    const projectArchetypeRoot = join(
      projectOwnedTarget,
      'node_modules/@waica/archetype-platformer',
    )
    const projectArchetypePackage = JSON.parse(
      await readFile(join(projectArchetypeRoot, 'package.json'), 'utf8'),
    )
    projectArchetypePackage.version = '7.7.7'
    await writeFile(
      join(projectArchetypeRoot, 'package.json'),
      `${JSON.stringify(projectArchetypePackage, null, 2)}\n`,
    )
    await writeFile(
      join(projectArchetypeRoot, 'dist/manifest.js'),
      [
        "class ProjectOnly { static componentName = 'ProjectOnly'; static params = {}; value = 77 }",
        'export const ARCHETYPE = {',
        "  id: 'platformer', label: 'Project-owned platformer',",
        '  scene: { waicaScene: 3, entities: [] }, blankScene: { waicaScene: 3, entities: [] },',
        '  registry: { components: { ProjectOnly }, prefabs: {}, ui: {} },',
        '  palette: [], prefabs: {}, art: [], entityIcons: {}, bindings: {}, actionLabels: {},',
        '  bundle: { roles: {} },',
        '}',
      ].join('\n'),
    )
    const projectOwnedListed = await sourceClient.callTool(
      { name: 'list_components', arguments: { project_path: projectOwnedTarget } },
      undefined,
      { timeout: 10_000 },
    )
    assert.ok(
      !('toolResult' in projectOwnedListed),
      'project-owned list_components unexpectedly became a task',
    )
    assert.equal(
      projectOwnedListed.isError,
      undefined,
      `project-owned list_components failed: ${sourceStderr}`,
    )
    assert.deepEqual(
      projectOwnedListed.structuredContent?.components?.map((component) => component.componentName),
      ['ProjectOnly'],
      'the checkout CLI must load the project-owned manifest rather than its own workspace copy',
    )
    assert.deepEqual(
      projectOwnedListed.structuredContent?.provenance?.find(
        (row) => row.package === '@waica/archetype-platformer',
      ),
      { package: '@waica/archetype-platformer', version: '7.7.7', source: 'project' },
    )
  } finally {
    await sourceClient.close().catch(() => {})
  }

  const stdioTarget = join(sandbox, 'stdio-game')
  const client = new Client({ name: 'waica-dist-smoke', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [packedCli, 'mcp'],
    cwd: sandbox,
    stderr: 'pipe',
  })
  let childStderr = ''
  transport.stderr?.on('data', (chunk) => {
    childStderr += chunk.toString()
  })
  try {
    await client.connect(transport, { timeout: 10_000 })
    // The packed CLI is the layout that ships, and the server resolves its
    // version by walking up from dist/mcp — which lands on the CLI's own
    // manifest here, not the one in packages/mcp. Only this rung exercises
    // that path; in a checkout the walk stops somewhere else entirely.
    assert.deepEqual(
      client.getServerVersion(),
      { name: '@waica/mcp', version: cliSource.version },
      'the packed server must report the shipping CLI version in its handshake',
    )
    const result = await client.callTool(
      {
        name: 'create_project',
        arguments: { project_path: stdioTarget, start: 'blank' },
      },
      undefined,
      { timeout: 10_000 },
    )
    assert.ok(!('toolResult' in result), 'create_project unexpectedly became a task')
    assert.equal(result.isError, undefined, `stdio create_project failed: ${childStderr}`)
    await access(join(stdioTarget, 'package.json'))
    await access(join(stdioTarget, 'src/scenes/main.scene.json'))

    await mkdir(join(stdioTarget, 'src/components'), { recursive: true })
    await mkdir(join(stdioTarget, 'src/objects'), { recursive: true })
    const componentSource = (target) =>
      [
        "import { Component } from '@waica/engine'",
        'export class PackedRef extends Component {',
        "  static componentName = 'PackedRef'",
        "  static params = { target: { ref: 'prefab' } }",
        `  target = ${JSON.stringify(target)}`,
        '}',
      ].join('\n')
    const componentFile = join(stdioTarget, 'src/components/packed-ref.ts')
    await writeFile(componentFile, componentSource('objects/missing-one'))
    await writeFile(
      join(stdioTarget, 'src/objects/probe.object.json'),
      JSON.stringify({
        waicaPrefab: 1,
        type: 'object',
        components: [{ type: 'PackedRef' }],
      }),
    )
    const validate = () =>
      client.callTool(
        { name: 'validate_project', arguments: { project_path: stdioTarget } },
        undefined,
        { timeout: 10_000 },
      )
    const firstValidation = await validate()
    assert.equal(
      firstValidation.isError,
      undefined,
      `packed validate_project failed: ${childStderr}`,
    )
    assert.ok(
      firstValidation.structuredContent?.findings?.some(
        (finding) =>
          finding.code === 'broken-prefab-ref' &&
          finding.ref === 'PackedRef.target' &&
          finding.message.includes('objects/missing-one'),
      ),
      'the packed MCP must execute project TypeScript and validate its ref metadata',
    )
    assert.ok(
      !firstValidation.structuredContent?.findings?.some((finding) =>
        finding.code.startsWith('component-load-'),
      ),
      'the packed native project-module loader must not report a load failure',
    )

    await writeFile(componentFile, componentSource('objects/missing-two'))
    const secondValidation = await validate()
    assert.ok(
      secondValidation.structuredContent?.findings?.some(
        (finding) =>
          finding.code === 'broken-prefab-ref' &&
          finding.message.includes('objects/missing-two'),
      ),
      'the packed long-lived MCP must observe an edited project module',
    )

    const exitingFile = join(stdioTarget, 'src/components/exits-before-reply.ts')
    await writeFile(exitingFile, 'process.exit(0)\n')
    const isolatedExit = await validate()
    assert.equal(
      isolatedExit.isError,
      undefined,
      `one exiting Project entry must remain finding data: ${childStderr}`,
    )
    assert.ok(
      isolatedExit.structuredContent?.findings?.some(
        (finding) =>
          finding.code === 'component-load-failed' &&
          finding.file === 'src/components/exits-before-reply.ts',
      ),
      'an entry that exits before replying must produce one file finding',
    )

    const afterExit = await client.callTool(
      { name: 'project_summary', arguments: { project_path: stdioTarget } },
      undefined,
      { timeout: 10_000 },
    )
    assert.equal(
      afterExit.isError,
      undefined,
      `the same packed MCP must answer after a Project child exits: ${childStderr}`,
    )
    assert.ok(
      afterExit.structuredContent?.components?.includes('exits-before-reply.ts'),
      'the subsequent static tool call must come from the still-live MCP process',
    )
  } finally {
    await client.close().catch(() => {})
  }

  // The packed leg repeats the critical happy path only; the topdown leg is
  // pnpm test:e2e's, over the checkout CLI.
  await runRuntimeE2e({
    root,
    cliPath: packedCli,
    engineRoot: join(nodeModules, '@waica/engine'),
    label: 'packed-cli',
    includeNegative: false,
    includeReload: false,
    includeAlias: false,
    includeTopdown: false,
    includeIsometric: false,
    includeProjection: false,
    includeSceneSwap: false,
    includeBatchParity: false,
    includeLighting: false,
    includePixelPerfect: false,
    includeAssetPrepare: false,
    includePlatformerSlopes: false,
    includeThirdPerson: false,
    includeEditor3d: false,
    // The editor's Safari and Firefox fallback runs in the `editor` e2e group.
    includeEditorFallback: false,
    // Third-party archetypes run in the `editor` e2e group too.
    includeThirdPartyArchetype: false,
    includeSceneFade: false,
    // The web export has its own e2e group, on a pinned Render Backend.
    includeWebExport: false,
  })

  console.log(
    'fresh packed packages load in plain Node and the packed `waica mcp` runs static and browser tools over real stdio',
  )
} finally {
  await rm(sandbox, { recursive: true, force: true })
}
