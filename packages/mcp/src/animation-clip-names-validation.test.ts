import { describe, expect, it } from 'vitest'
import { animationFile, FIELD, heroOf, holding, libraryFile, messages, MORE, MOVES, namedProject, PREFAB, problems, rigProject } from './test-animation-files.js'

// Issue #558: the name an entry of `animationFiles` gives the clip of its file,
// where it does not count and what is said of one that cannot apply.

describe('validate_project and the names that entries give clips (issue #558)', () => {
  it('reports the name inside the file as missing', async () => {
    const result = await namedProject(false, {}, { run: { clip: 'mixamo.com' } })

    expect(problems(result).map(({ code, ref }) => [code, ref])).toEqual([['missing-clip', 'StateMachine.states.run.clip']])
  })

  it('reports a name two entries give as a clip that never plays, and nothing more', async () => {
    const animationFiles = [{ file: MOVES, as: 'trot' }, { file: MORE, as: 'trot' }]
    const result = await rigProject({ [MOVES]: libraryFile('translation'), [MORE]: libraryFile('rotation'), [PREFAB]: heroOf({ animationFiles }) })

    expect(problems(result).map(({ code, ref }) => [code, ref])).toEqual([['animation-clip-shadowed', FIELD]])
  })
})

describe('validate_project and an as it cannot apply (issue #558)', () => {
  it.each([
    ['names of their own', ['wave', 'kick']],
    ['one name between them', ['wave', 'wave']],
  ])('warns about one on a file with several clips, with %s, and keeps their names', async (_case, names) => {
    // Written by hand: an object cannot hold two clips of one name.
    const document = JSON.stringify({
      asset: { version: '2.0' },
      scenes: [{ nodes: [0] }],
      nodes: [{ name: 'leg.L' }],
      animations: names.map((name) => ({ name, channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }], samplers: [{ input: 0, output: 1 }] })),
    })
    const result = await rigProject({ [MOVES]: document, [PREFAB]: heroOf({ animationFiles: [{ file: MOVES, as: 'trot' }], initialClip: 'wave' }) })

    expect(problems(result).map(({ severity, code, ref }) => [severity, code, ref])).toEqual([['warning', 'animation-clip-name-ignored', FIELD]])
    expect(messages(result, 'animation-clip-name-ignored')).toEqual([holding(`animation file "${MOVES}" has several clips, so the "as" of its entry, "trot", names none of them`)])
  })

  it.each([
    ['an empty text', ''],
    ['not text', 3],
  ])('reports one that is %s as an invalid entry, and the clip keeps its name', async (_case, as) => {
    const result = await rigProject({ [MOVES]: animationFile({ wave: { 'leg.L': 'rotation' } }), [PREFAB]: heroOf({ animationFiles: [{ file: MOVES, as }], initialClip: 'wave' }) })

    expect(problems(result).map(({ severity, code }) => [severity, code])).toEqual([['error', 'invalid-animation-file']])
    expect(messages(result, 'invalid-animation-file')).toEqual([holding('its as is not a name')])
  })
})
