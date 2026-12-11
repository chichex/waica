// Test support for the desktop export, excluded from builds: a fake `vite
// build`, a fake @electron/packager that writes the tree the real one writes,
// and readers for what the export leaves behind. Temporary Projects and the
// zip reader are ../export/test-project.ts, which the web export shares.
import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import type { PackageManager } from '../export/project-install.js'
import { tempDir, writeTree } from '../export/test-project.js'
import type { ExportDeps, PackagerCall } from './export.js'

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** A valid size×size RGBA PNG whose pixels are `rgb`. */
export function makePng(size: number, rgb: [number, number, number]): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  const row = Buffer.alloc(1 + size * 4)
  for (let x = 0; x < size; x += 1) row.set([...rgb, 255], 1 + x * 4)
  const pixels = Buffer.concat(Array.from({ length: size }, () => row))
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

export async function sha256(file: string): Promise<string> {
  return createHash('sha256').update(await readFile(file)).digest('hex')
}

/** Where a fake packaged app keeps resources/app, as the real packager lays it out per platform. */
export function appResources(folder: string, platform: string, name: string): string {
  return platform === 'darwin'
    ? path.join(folder, `${name}.app`, 'Contents', 'Resources', 'app')
    : path.join(folder, 'resources', 'app')
}

/** Writes what @electron/packager writes for one target: the executable, a stamp that changes per build, and resources/app. */
async function fakePackage(call: PackagerCall, build: number): Promise<string> {
  const folder = path.join(call.out, `${call.name}-${call.platform}-${call.arch}`)
  await cp(call.dir, appResources(folder, call.platform, call.executableName), { recursive: true })
  await writeFile(path.join(folder, 'build-stamp.txt'), `build ${build}`)
  if (call.platform === 'win32') await writeFile(path.join(folder, `${call.executableName}.exe`), 'MZ')
  if (call.platform === 'linux') await writeFile(path.join(folder, call.executableName), '#!/bin/sh\n', { mode: 0o755 })
  if (call.platform === 'darwin') {
    const framework = path.join(folder, `${call.name}.app`, 'Contents', 'Frameworks', 'Electron Framework.framework')
    await mkdir(path.join(framework, 'Versions', 'A'), { recursive: true })
    await symlink('A', path.join(framework, 'Versions', 'Current'))
  }
  return folder
}

/** A stand-in for the compiled shell (dist/export-desktop/shell): its entry and one module it imports. */
async function fakeShellDir(): Promise<string> {
  const shellDir = await tempDir('waica-export-shell-')
  await writeTree(shellDir, {
    'main.js': "import './shell.js'\n",
    'shell.js': 'export {}\n',
  })
  return shellDir
}

/** Fake dependencies: a build that writes a tiny dist, a packager that records its calls, and a log. */
export async function fakeDeps(overrides: Partial<ExportDeps> = {}) {
  const shellDir = await fakeShellDir()
  const packaged: PackagerCall[] = []
  const lines: { info: string[]; warn: string[] } = { info: [], warn: [] }
  const builds: { project: string; outDir: string; base: string }[] = []
  const installs: { dir: string; manager: PackageManager }[] = []
  /** `install` and `build`, in the order the export ran them. */
  const calls: string[] = []
  const deps: ExportDeps = {
    installDependencies: (dir, manager) => {
      installs.push({ dir, manager })
      calls.push('install')
      return Promise.resolve()
    },
    build: async (project, outDir, base) => {
      calls.push('build')
      builds.push({ project, outDir, base })
      await writeTree(outDir, {
        'index.html': '<!doctype html><canvas id="game"></canvas>',
        'waica.params.json': '{}',
        'assets/index-abc.js': 'console.log(1)',
      })
    },
    packager: async (call) => [await fakePackage(call, packaged.push(call))],
    installSteamworks: () => Promise.reject(new Error('this test expected no Steam install')),
    log: { info: (line) => lines.info.push(line), warn: (line) => lines.warn.push(line) },
    shellDir,
    electronVersion: '44.7.2',
    ...overrides,
  }
  return { deps, packaged, lines, builds, installs, calls }
}

/** sha256 of every file below `root`, by path relative to it. */
export async function treeDigests(root: string): Promise<Record<string, string>> {
  const digests: Record<string, string> = {}
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = path.join(entry.parentPath, entry.name)
    digests[path.relative(root, file)] = await sha256(file)
  }
  return digests
}
