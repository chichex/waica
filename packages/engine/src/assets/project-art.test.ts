import { describe, expect, it } from 'vitest'
import { globsArtSubfolders, isBundledArtPath, withArtSubfolders } from './project-art'

const OLD = `// Your art (src/art/*)
const artFiles = import.meta.glob<string>('./art/*', {
  eager: true,
})
`
const NEW = OLD.replace("'./art/*'", "'./art/**/*'")

describe('globsArtSubfolders', () => {
  it('is true for a recursive glob over src/art, in any quoting or root', () => {
    expect(globsArtSubfolders(NEW)).toBe(true)
    expect(globsArtSubfolders('import.meta.glob("./art/**/*.png")')).toBe(true)
    expect(globsArtSubfolders("import.meta.glob(['/src/art/**'])")).toBe(true)
  })

  it('is false for the one-level glob, a commented-out one, an exclusion and no glob', () => {
    expect(globsArtSubfolders(OLD)).toBe(false)
    expect(globsArtSubfolders("  // import.meta.glob('./art/**/*')")).toBe(false)
    expect(globsArtSubfolders("import.meta.glob(['./art/*', '!./art/**/*.psd'])")).toBe(false)
    expect(globsArtSubfolders('')).toBe(false)
  })
})

describe('comments around the glob', () => {
  const FLAT = "import.meta.glob('./art/*')"

  it('ignores a recursive glob named in a trailing or block comment', () => {
    expect(globsArtSubfolders(`${FLAT} // was './art/**/*'`)).toBe(false)
    expect(globsArtSubfolders(`/*\n  import.meta.glob('./art/**')\n*/\n${FLAT}`)).toBe(false)
  })

  it('still reads a glob that follows a url or a comment on its line', () => {
    expect(globsArtSubfolders("const a = 'http://x'; import.meta.glob('./art/**/*')")).toBe(true)
    expect(globsArtSubfolders("/* art */ import.meta.glob('./art/**/*')")).toBe(true)
  })

  it('rewrites the live glob past a commented-out one, and nothing when only a comment has it', () => {
    const rewritten = withArtSubfolders(`// ${FLAT}\n${FLAT}\n`)
    expect(globsArtSubfolders(rewritten ?? '')).toBe(true)
    expect(withArtSubfolders(`// ${FLAT}\n`)).toBeNull()
  })
})

describe('withArtSubfolders', () => {
  it('rewrites only the one-level glob', () => {
    expect(withArtSubfolders(OLD)).toBe(NEW)
  })

  it('returns null when there is no such glob to rewrite', () => {
    expect(withArtSubfolders(NEW)).toBeNull()
    expect(withArtSubfolders("import.meta.glob('./art/*.png')")).toBeNull()
  })
})

describe('isBundledArtPath', () => {
  it('takes a file directly in src/art either way, a nested one only with subfolders', () => {
    expect(isBundledArtPath('src/art/hero.png', false)).toBe(true)
    expect(isBundledArtPath('src/art/enemies/slime.png', false)).toBe(false)
    expect(isBundledArtPath('src/art/enemies/slime.png', true)).toBe(true)
  })

  it('skips what Vite never globs, and anything outside src/art', () => {
    expect(isBundledArtPath('src/art/.cache/a.png', true)).toBe(false)
    expect(isBundledArtPath('src/art/.hidden.png', false)).toBe(false)
    expect(isBundledArtPath('src/art/node_modules/a.png', true)).toBe(false)
    expect(isBundledArtPath('public/a.png', true)).toBe(false)
  })
})
