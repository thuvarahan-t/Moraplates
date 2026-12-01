import assert from 'node:assert/strict'
import test from 'node:test'
import { isColomboWeekday, isLunchWindow } from '../../src/lib/mealWindow.js'

const NUDGE_PREFIX = 'mp.headingNudge.v1.'

function atColombo(year, month, day, hour, minute = 0) {
  return Date.UTC(year, month - 1, day, hour, minute) - 330 * 60_000
}

function scheduleHeadingPostNudge(store, userId, canteenId, canteenName, now = Date.now()) {
  store.set(NUDGE_PREFIX + userId, JSON.stringify({ canteenId, canteenName, dueAt: now + 45 * 60_000 }))
}

function consumeHeadingPostNudge(store, userId, now = Date.now()) {
  const key = NUDGE_PREFIX + userId
  const raw = store.get(key)
  if (!raw) return null
  const nudge = JSON.parse(raw)
  if (!nudge?.canteenId || nudge.dueAt > now) return null
  store.delete(key)
  return nudge
}

test('weekday lunch window is the only engagement clock', () => {
  assert.equal(isLunchWindow(atColombo(2026, 12, 1, 12, 0)), true)
  assert.equal(isColomboWeekday(atColombo(2026, 12, 1, 12, 0)), true)
  assert.equal(isColomboWeekday(atColombo(2026, 12, 5, 12, 0)), false)
  assert.equal(isLunchWindow(atColombo(2026, 12, 1, 16, 0)), false)
})

test('heading post nudge is scoped per user and only releases after due time', () => {
  const store = new Map()
  const now = Date.now()
  scheduleHeadingPostNudge(store, 'a', 'civil', 'Civil', now)
  scheduleHeadingPostNudge(store, 'b', 'eng', 'Eng', now)
  assert.equal(consumeHeadingPostNudge(store, 'a', now + 10_000), null)
  const due = now + 45 * 60_000
  assert.deepEqual(consumeHeadingPostNudge(store, 'a', due + 1), {
    canteenId: 'civil',
    canteenName: 'Civil',
    dueAt: due,
  })
  assert.ok(store.get(NUDGE_PREFIX + 'b'))
  assert.equal(consumeHeadingPostNudge(store, 'a', due + 1), null)
})
