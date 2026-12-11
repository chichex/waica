// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { renderInspector } from '../inspector-test-support'
import type { ArtItem } from '../use-project-art'

afterEach(cleanup)

function image(path: string): ArtItem {
  const label = path.slice(path.lastIndexOf('/') + 1)
  return { label, url: `url:${path}`, uri: path, path, kind: 'image' }
}

// The built game resolves src/art only, and validate_project reports a
// "public/..." texture, so no picker may offer to write one (issue #290).
it('does not offer public/ images as textures', () => {
  renderInspector(
    { kind: 'entity', sceneName: 'main', entity: { name: 'Hero', components: [{ type: 'Sprite', props: { texture: 'src/art/a.png' } }] } },
    { art: [image('src/art/a.png'), image('src/art/b.png'), image('public/logo.png')] },
  )

  fireEvent.click(screen.getByTitle(/Click to change the image/))

  expect(screen.getByTitle(/b\.png/)).toBeDefined()
  expect(screen.queryByTitle(/logo\.png/)).toBeNull()
})
