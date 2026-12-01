import assert from 'node:assert/strict'
import test from 'node:test'

test('motion module exports a live reduced-motion flag and subscriber', async () => {
  const motion = await import('../../src/lib/motion.js')
  assert.equal(typeof motion.REDUCED_MOTION, 'boolean')
  assert.equal(typeof motion.subscribeReducedMotion, 'function')
  let calls = 0
  const stop = motion.subscribeReducedMotion(() => { calls += 1 })
  assert.equal(typeof stop, 'function')
  stop()
  assert.equal(calls, 0)
})
