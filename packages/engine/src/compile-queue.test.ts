import { expect, it, vi } from 'vitest'
import { CompileQueue } from './compile-queue.js'

/** A work that goes on until the test ends it or fails it. */
function held(): { work: () => Promise<void>; end: () => void; fail: () => void } {
  let end = (): void => {}
  let fail = (): void => {}
  const promise = new Promise<void>((resolve, reject) => {
    end = resolve
    fail = () => reject(new Error('compile lost'))
  })
  return { work: () => promise, end, fail }
}

it.each(['end', 'fail'] as const)('starts nothing on a second now() while the first goes on, and does once it is over: %s', async (how) => {
  const queue = new CompileQueue()
  const first = held()
  const second = vi.fn(() => Promise.resolve())
  queue.now(first.work)

  queue.now(second)
  expect(second).not.toHaveBeenCalled()
  first[how]()
  await queue.add(() => Promise.resolve())
  queue.now(second)

  expect(second).toHaveBeenCalledTimes(1)
})

it('runs what is added once what now() started is over', async () => {
  const queue = new CompileQueue()
  const first = held()
  const added = vi.fn(() => Promise.resolve())
  queue.now(first.work)

  const done = queue.add(added)
  await Promise.resolve()
  expect(added).not.toHaveBeenCalled()
  first.end()
  await done

  expect(added).toHaveBeenCalledTimes(1)
})
