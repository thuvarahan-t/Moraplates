import assert from 'node:assert/strict'
import test from 'node:test'
import {
  colomboMinuteOfDay,
  currentMealWindow,
  isColomboWeekday,
  isMondayVoteOpen,
  mealWindowStartedAt,
} from '../../src/lib/mealWindow.js'

/** Build a Date for Asia/Colombo wall clock via UTC+5:30 offset. */
function atColombo(year, month, day, hour, minute = 0) {
  return Date.UTC(year, month - 1, day, hour, minute) - 330 * 60_000
}

test('meal windows map Colombo clock to breakfast lunch tea dinner', () => {
  assert.equal(currentMealWindow(atColombo(2026, 12, 1, 8, 0))?.id, 'breakfast')
  assert.equal(currentMealWindow(atColombo(2026, 12, 1, 12, 0))?.id, 'lunch')
  assert.equal(currentMealWindow(atColombo(2026, 12, 1, 16, 0))?.id, 'tea')
  assert.equal(currentMealWindow(atColombo(2026, 12, 1, 19, 0))?.id, 'dinner')
  assert.equal(currentMealWindow(atColombo(2026, 12, 1, 10, 0)), null)
  assert.equal(currentMealWindow(atColombo(2026, 12, 1, 22, 0)), null)
})

test('mealWindowStartedAt returns the Colombo start of the active window', () => {
  const lunch = currentMealWindow(atColombo(2026, 12, 1, 12, 30))
  const start = mealWindowStartedAt(lunch, atColombo(2026, 12, 1, 12, 30))
  assert.equal(colomboMinuteOfDay(start), 11 * 60 + 15)
})

test('Monday vote open is after 08:00 Colombo on Mondays only', () => {
  // 2026-11-30 is Monday
  assert.equal(isMondayVoteOpen(atColombo(2026, 11, 30, 8, 5)), true)
  assert.equal(isMondayVoteOpen(atColombo(2026, 11, 30, 7, 50)), false)
  assert.equal(isMondayVoteOpen(atColombo(2026, 12, 1, 9, 0)), false)
})

test('weekday helper treats Sat Sun as weekend', () => {
  assert.equal(isColomboWeekday(atColombo(2026, 12, 1, 12, 0)), true) // Tue
  assert.equal(isColomboWeekday(atColombo(2026, 12, 5, 12, 0)), false) // Sat
})
