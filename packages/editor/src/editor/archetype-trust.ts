// Trusting a third-party archetype (ADR 0051). Its code runs inside the
// editor page, with what the editor can reach (the open project's files), and
// inside the game. So before it runs the first time for a project, the person
// is told so in plain words and asked; the answer is remembered per project,
// package and version in one localStorage key, so a new version asks again.
import type { TrustRequest } from '../project/package-archetype'

const KEY = 'waica:editor:trusted-archetypes'

/** The prompt that asks whether to run a package's code. */
export function trustQuestion({ packageName, version }: TrustRequest): string {
  return (
    `This project's archetype comes from the package ${packageName} ${version}, which waica does not ship.\n\n` +
    "Its code runs inside the editor, with the editor's access to this project's files, and inside the game. " +
    'waica did not review it. Open the project only if you trust where the package came from.\n\n' +
    `Run ${packageName} ${version}?`
  )
}

function entryOf({ project, packageName, version }: TrustRequest): string {
  return `${project}|${packageName}@${version}`
}

function trusted(storage: Storage): string[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}

/**
 * True when the person trusts `request`'s package to run: already trusted for
 * this project and version, or answered yes now (and then remembered). A
 * storage that throws remembers nothing, so the question comes back.
 */
export function trustArchetypePackage(
  request: TrustRequest,
  ask: (question: string) => boolean = (question) => window.confirm(question),
  storage: Storage | null = globalThis.localStorage ?? null,
): boolean {
  const entry = entryOf(request)
  const known = storage ? trusted(storage) : []
  if (known.includes(entry)) return true
  if (!ask(trustQuestion(request))) return false
  try {
    storage?.setItem(KEY, JSON.stringify([...known, entry]))
  } catch {
    // Storage unavailable: trusted for this session's open only.
  }
  return true
}
