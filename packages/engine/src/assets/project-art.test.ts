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
    expect(globsArtSubfolders("  // import.meta.glob('./art/**/*')\n * './art/**/*'")).toBe(false)
    expect(globsArtSubfolders("import.meta.glob(['./art/*', '!./art/**/*.psd'])")).toBe(false)
    expect(globsArtSubfolders('')).toBe(false)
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
