import { currentMealWindow, mealWindowStartedAt } from './mealWindow'
import { fetchPlatesByCanteenSince } from '../data/mealPlates'
import { canteenIsOpenAppearance } from './food'

const OPT_KEY = 'mp.mealPushOptIn'

function sentKey(userId) {
  return userId ? `mp.mealPushSent.v1.${userId}` : 'mp.mealPushSent.v1.guest'
}

export function mealPushOptedIn() {
  try { return localStorage.getItem(OPT_KEY) === '1' } catch { return false }
}

export function setMealPushOptIn(on) {
  try { localStorage.setItem(OPT_KEY, on ? '1' : '0') } catch { /* ignore */ }
}

function sentToday(userId) {
  try {
    return JSON.parse(localStorage.getItem(sentKey(userId)) || '{}')
  } catch {
    return {}
  }
}

function alreadySent(userId, mealId, now) {
  const day = new Date(now + 330 * 60_000).toISOString().slice(0, 10)
  const prev = sentToday(userId)
  if (prev.day !== day) return false
  const list = prev.meals || []
  return list.includes(mealId) || list.length >= 2
}

function markSent(userId, mealId, now) {
  const day = new Date(now + 330 * 60_000).toISOString().slice(0, 10)
  const prev = sentToday(userId)
  const list = prev.day === day ? (prev.meals || []) : []
  if (list.includes(mealId) || list.length >= 2) return false
  try {
    localStorage.setItem(sentKey(userId), JSON.stringify({ day, meals: [...list, mealId] }))
  } catch { /* ignore */ }
  return true
}

/**
 * Opt-in lunch/dinner tip when Notification permission is granted and user has pins or a vote.
 * Max 2 meal tips per Colombo day. markSent only after a successful notification.
 */
export async function maybeSendMealReminder({
  userId = null,
  canteens = [],
  pinIds = [],
  voteCanteenId = null,
  pinsReady = true,
  voteReady = true,
  now = Date.now(),
} = {}) {
  if (!mealPushOptedIn()) return false
  if (!pinsReady || !voteReady) return false
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false

  const meal = currentMealWindow(now)
  if (!meal || (meal.id !== 'lunch' && meal.id !== 'dinner')) return false
  if (alreadySent(userId, meal.id, now)) return false

  const targets = pinIds.length
    ? pinIds.map(id => canteens.find(c => c.id === id)).filter(Boolean)
    : voteCanteenId
      ? [canteens.find(c => c.id === voteCanteenId)].filter(Boolean)
      : []
  if (!targets.length) return false

  const since = mealWindowStartedAt(meal, now)
  let counts = new Map()
  try { counts = await fetchPlatesByCanteenSince(since) } catch { /* ignore */ }

  const pick = targets.find(c => canteenIsOpenAppearance(c, now)) || targets[0]
  const plates = counts.get(pick.id) ?? 0
  const body = `${pick.name}${canteenIsOpenAppearance(pick, now) ? ' open' : ''} · ${plates} plate${plates === 1 ? '' : 's'} this ${meal.label}`

  try {
    const reg = await navigator.serviceWorker?.ready
    if (reg?.showNotification) {
      await reg.showNotification('MoraPlates', {
        body,
        tag: `meal-${meal.id}`,
        data: { path: '/' },
        icon: '/icons/icon-192.png',
      })
    } else {
      // eslint-disable-next-line no-new
      new Notification('MoraPlates', { body, tag: `meal-${meal.id}`, data: { path: '/' } })
    }
    markSent(userId, meal.id, now)
    return true
  } catch {
    return false
  }
}
