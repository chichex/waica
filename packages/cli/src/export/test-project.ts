// Test support shared by the exports (desktop and web), excluded from builds:
// temporary Projects and directories, and a reader for the zips they write.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const roots: string[] = []

/** A fresh temporary directory, removed by cleanupTemp(). */
export async function tempDir(prefix = 'waica-export-test-'): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix))
  roots.push(root)
  return root
}

export async function cleanupTemp(): Promise<void> {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
}

export async function writeTree(root: string, files: Readonly<Record<string, string | Uint8Array>>): Promise<void> {
  for (const [relative, contents] of Object.entries(files)) {
    const target = path.join(root, relative)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, contents)
  }
}

/** A minimal waica Project, installed (it has node_modules), with `game` merged into its game.json. */
export async function makeProject(
  game: Record<string, unknown> = {},
  files: Readonly<Record<string, string | Uint8Array>> = {},
): Promise<string> {
  const root = await tempDir('waica-export-project-')
  await writeTree(root, {
    'package.json': JSON.stringify({ name: 'hero-quest', version: '1.2.3', private: true, type: 'module' }),
    'src/game.json': JSON.stringify({
      waicaGame: 1,
      archetype: 'platformer',
      resolution: { mode: 'fixed', width: 640, height: 360 },
      pixelsPerUnit: 16,
      ...game,
    }),
    'node_modules/.keep': '',
    ...files,
  })
  return root
}

export interface ZipEntry {
  name: string
  /** The Unix mode yazl stores in the high half of the external attributes. */
  mode: number
}

/** The entries of a zip's central directory: enough to check names, modes and symlinks. */
export function zipEntries(zip: Buffer): ZipEntry[] {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const count = zip.readUInt16LE(end + 10)
  let offset = zip.readUInt32LE(end + 16)
  const entries: ZipEntry[] = []
  for (let index = 0; index < count; index += 1) {
    const nameLength = zip.readUInt16LE(offset + 28)
    const extraLength = zip.readUInt16LE(offset + 30)
    const commentLength = zip.readUInt16LE(offset + 32)
    const mode = zip.readUInt32LE(offset + 38) >>> 16
    entries.push({ name: zip.toString('utf8', offset + 46, offset + 46 + nameLength), mode })
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}
