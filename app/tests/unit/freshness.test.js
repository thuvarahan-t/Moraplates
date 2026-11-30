import assert from 'node:assert/strict'
import test from 'node:test'
import { canteenExpiry, nextVoteWeek, startOfColomboDay } from '../../src/data/freshness.js'

test('the daily count follows Colombo midnight and rankings follow Monday at 08:00', () => {
  const midnight = Date.parse('2026-11-30T00:00:00+05:30')
  const monday = Date.parse('2026-11-30T08:00:00+05:30')
  assert.equal(startOfColomboDay(midnight - 1), Date.parse('2026-11-29T00:00:00+05:30'))
  assert.equal(startOfColomboDay(midnight), midnight)
  assert.equal(nextVoteWeek(monday - 1), monday)
  assert.equal(nextVoteWeek(monday), Date.parse('2026-12-07T08:00:00+05:30'))
})

test('catalog expiry is capped at the next active status change', () => {
  const now = Date.parse('2026-11-30T12:00:00+05:30')
  const canteens = [
    { closedUntil: '2026-11-30T11:30:00+05:30', openUntil: '2026-11-30T12:20:00+05:30' },
    { closedUntil: '2026-11-30T12:05:00+05:30' },
  ]
  assert.equal(canteenExpiry(canteens, now), Date.parse('2026-11-30T12:05:00+05:30'))
})
