import { supabase } from '../lib/supabase'
import { mealWindowStartedAt } from '../lib/mealWindow'
import { samplePosts } from './feed'
import { SAMPLE_CANTEENS } from './sample'

let revision = 0
const listeners = new Set()
const countCache = new Map()
const thumbCache = new Map()

export function getMealPlatesRevision() {
  return revision
}

export function bumpMealPlates() {
  revision += 1
  countCache.clear()
  thumbCache.clear()
  listeners.forEach(fn => {
    try { fn(revision) } catch { /* ignore */ }
  })
  return revision
}

export function subscribeMealPlates(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Counts posts with a food + photo per canteen since the meal window started. */
export async function fetchPlatesByCanteenSince(sinceMs) {
  if (!sinceMs) return new Map()
  const key = String(sinceMs)
  if (countCache.has(key)) return countCache.get(key)

  const promise = (async () => {
    if (!supabase) {
      const counts = new Map()
      for (const post of samplePosts()) {
        if (post.createdAt < sinceMs || !post.food || !post.photo) continue
        counts.set(post.canteenId, (counts.get(post.canteenId) ?? 0) + 1)
      }
      return counts
    }
    const { data, error } = await supabase.from('posts')
      .select('canteen_id')
      .not('food_id', 'is', null)
      .not('photo_path', 'is', null)
      .gte('created_at', new Date(sinceMs).toISOString())
    if (error) throw error
    const counts = new Map()
    for (const row of data ?? []) {
      counts.set(row.canteen_id, (counts.get(row.canteen_id) ?? 0) + 1)
    }
    return counts
  })()

  countCache.set(key, promise)
  try {
    return await promise
  } catch (e) {
    countCache.delete(key)
    throw e
  }
}

/** Newest plate photo URL per canteen since `sinceMs` (best-effort, per-canteen). */
export async function fetchLatestPlateThumbsSince(sinceMs, canteenIds) {
  if (!sinceMs || !canteenIds?.length) return new Map()
  const key = `${sinceMs}:${[...canteenIds].sort().join(',')}`
  if (thumbCache.has(key)) return thumbCache.get(key)

  const promise = (async () => {
    if (!supabase) {
      const thumbs = new Map()
      for (const post of samplePosts()) {
        if (post.createdAt < sinceMs || !canteenIds.includes(post.canteenId) || !post.photo) continue
        if (!thumbs.has(post.canteenId)) thumbs.set(post.canteenId, post.photo)
      }
      return thumbs
    }
    const { data, error } = await supabase.from('posts')
      .select('canteen_id, photo_path, created_at')
      .not('food_id', 'is', null)
      .not('photo_path', 'is', null)
      .in('canteen_id', canteenIds)
      .gte('created_at', new Date(sinceMs).toISOString())
      .order('created_at', { ascending: false })
      .limit(Math.max(canteenIds.length * 8, 40))
    if (error) throw error
    const { photoUrl } = await import('../lib/photos')
    const thumbs = new Map()
    for (const row of data ?? []) {
      if (thumbs.has(row.canteen_id)) continue
      thumbs.set(row.canteen_id, photoUrl(row.photo_path))
    }
    return thumbs
  })()

  thumbCache.set(key, promise)
  try {
    return await promise
  } catch (e) {
    thumbCache.delete(key)
    throw e
  }
}

export function demoPinsFallback() {
  return SAMPLE_CANTEENS.slice(0, 3).map(c => c.id)
}

export { mealWindowStartedAt }
