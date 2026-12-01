/** Colombo meal clocks for the home decision tray. */

const COLOMBO_OFFSET = 330 * 60_000

export const MEAL_WINDOWS = {
  breakfast: { id: 'breakfast', label: 'breakfast', openLabel: 'Open for breakfast', start: 7 * 60, end: 9 * 60 + 30 },
  lunch: { id: 'lunch', label: 'lunch', openLabel: 'Open for lunch', start: 11 * 60 + 15, end: 14 * 60 + 15 },
  tea: { id: 'tea', label: 'tea', openLabel: 'Open for tea', start: 15 * 60 + 30, end: 17 * 60 },
  dinner: { id: 'dinner', label: 'dinner', openLabel: 'Open for dinner', start: 18 * 60, end: 20 * 60 + 30 },
}

export function colomboMinuteOfDay(now = Date.now()) {
  const local = new Date(now + COLOMBO_OFFSET)
  return local.getUTCHours() * 60 + local.getUTCMinutes()
}

export function startOfColomboMinute(now = Date.now()) {
  const local = new Date(now + COLOMBO_OFFSET)
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - COLOMBO_OFFSET
}

/** Active meal window, or null when outside meal hours. */
export function currentMealWindow(now = Date.now()) {
  const minute = colomboMinuteOfDay(now)
  return Object.values(MEAL_WINDOWS).find(window => minute >= window.start && minute < window.end) ?? null
}

/** Instant the current (or given) meal window started in Colombo time. */
export function mealWindowStartedAt(window = currentMealWindow(), now = Date.now()) {
  if (!window) return null
  return startOfColomboMinute(now) + window.start * 60_000
}

export function isLunchWindow(now = Date.now()) {
  return currentMealWindow(now)?.id === 'lunch'
}

/** Monday after 08:00 Colombo — weekly vote ritual surface. */
export function isMondayVoteOpen(now = Date.now()) {
  const local = new Date(now + COLOMBO_OFFSET)
  if (local.getUTCDay() !== 1) return false
  return colomboMinuteOfDay(now) >= 8 * 60
}

export function colomboWeekday(now = Date.now()) {
  return new Date(now + COLOMBO_OFFSET).getUTCDay()
}

/** True Mon–Fri in Colombo. */
export function isColomboWeekday(now = Date.now()) {
  const day = colomboWeekday(now)
  return day >= 1 && day <= 5
}
