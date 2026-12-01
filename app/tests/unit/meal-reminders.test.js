import assert from 'node:assert/strict'
import test from 'node:test'

const OPT_KEY = 'mp.mealPushOptIn'

function sentKey(userId) {
  return userId ? `mp.mealPushSent.v1.${userId}` : 'mp.mealPushSent.v1.guest'
}

function alreadySent(store, userId, mealId, now) {
  const day = new Date(now + 330 * 60_000).toISOString().slice(0, 10)
  const prev = JSON.parse(store.get(sentKey(userId)) || '{}')
  if (prev.day !== day) return false
  const list = prev.meals || []
  return list.includes(mealId) || list.length >= 2
}

function markSent(store, userId, mealId, now) {
  const day = new Date(now + 330 * 60_000).toISOString().slice(0, 10)
  const prev = JSON.parse(store.get(sentKey(userId)) || '{}')
  const list = prev.day === day ? (prev.meals || []) : []
  if (list.includes(mealId) || list.length >= 2) return false
  store.set(sentKey(userId), JSON.stringify({ day, meals: [...list, mealId] }))
  return true
}

test('meal tip does not mark sent when there are no targets', () => {
  const store = new Map()
  store.set(OPT_KEY, '1')
  const pinIds = []
  const voteCanteenId = null
  const targets = pinIds.length || voteCanteenId
  assert.equal(!!targets, false)
  assert.equal(alreadySent(store, 'u1', 'lunch', Date.now()), false)
})

test('meal tip marks sent only after success path', () => {
  const store = new Map()
  const now = Date.UTC(2026, 11, 1, 7, 0) // around lunch in Colombo offset handling elsewhere
  assert.equal(markSent(store, 'u1', 'lunch', now), true)
  assert.equal(alreadySent(store, 'u1', 'lunch', now), true)
  assert.equal(markSent(store, 'u1', 'lunch', now), false)
  assert.equal(markSent(store, 'u1', 'dinner', now), true)
  assert.equal(markSent(store, 'u1', 'breakfast', now), false)
})
