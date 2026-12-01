import { isColomboWeekday, isLunchWindow } from './mealWindow'
import { recordLunchEngagement, fetchMyLunchStreak } from '../data/checkins'

function streakKey(userId) {
  return userId ? `mp.lunchStreak.v1.${userId}` : null
}

function nudgeKey(userId) {
  return userId ? `mp.headingNudge.v1.${userId}` : null
}

function readLocal(userId) {
  const key = streakKey(userId)
  if (!key) return {}
  try {
    return JSON.parse(localStorage.getItem(key) || '{}')
  } catch {
    return {}
  }
}

function writeLocal(userId, next) {
  const key = streakKey(userId)
  if (!key) return
  try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* ignore */ }
}

function colomboDayKey(now = Date.now()) {
  const local = new Date(now + 330 * 60_000)
  return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}-${String(local.getUTCDate()).padStart(2, '0')}`
}

/** Hydrate streak from server for the signed-in account. */
export async function hydrateLunchStreak(userId) {
  if (!userId) return 0
  try {
    const streak = await fetchMyLunchStreak()
    writeLocal(userId, { ...readLocal(userId), streak, syncedAt: Date.now() })
    return streak
  } catch {
    return readLocal(userId).streak ?? 0
  }
}

/** Mark lunch engagement during weekday lunch. Returns server/local streak. */
export async function markLunchEngagement(userId, now = Date.now()) {
  if (!userId) return 0
  if (!isLunchWindow(now) || !isColomboWeekday(now)) {
    return readLocal(userId).streak ?? 0
  }
  const day = colomboDayKey(now)
  const prev = readLocal(userId)
  try {
    const streak = await recordLunchEngagement()
    writeLocal(userId, { lastDay: day, streak, markedAt: now })
    return streak
  } catch {
    // Do not invent a streak on RPC failure.
    return prev.streak ?? 0
  }
}

export function readLunchStreakLocal(userId) {
  if (!userId) return 0
  return readLocal(userId).streak ?? 0
}

export function scheduleHeadingPostNudge(userId, canteenId, canteenName) {
  const key = nudgeKey(userId)
  if (!key || !canteenId) return
  try {
    localStorage.setItem(key, JSON.stringify({
      canteenId,
      canteenName,
      dueAt: Date.now() + 45 * 60_000,
    }))
  } catch { /* ignore */ }
}

export function peekHeadingPostNudge(userId, now = Date.now()) {
  const key = nudgeKey(userId)
  if (!key) return null
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const nudge = JSON.parse(raw)
    if (!nudge?.canteenId || nudge.dueAt > now) return null
    return nudge
  } catch {
    return null
  }
}

export function consumeHeadingPostNudge(userId, now = Date.now()) {
  const key = nudgeKey(userId)
  if (!key) return null
  const nudge = peekHeadingPostNudge(userId, now)
  if (!nudge) return null
  try { localStorage.removeItem(key) } catch { /* ignore */ }
  return nudge
}

export function clearHeadingPostNudge(userId, canteenId) {
  const key = nudgeKey(userId)
  if (!key) return
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return
    const nudge = JSON.parse(raw)
    if (!canteenId || nudge?.canteenId === canteenId) localStorage.removeItem(key)
  } catch { /* ignore */ }
}
