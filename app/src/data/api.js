import { supabase } from '../lib/supabase'
import { QUERY_MAX_AGE } from './queryCache'
import { fetchPublicCatalog } from './publicCatalog.js'
import { fetchFoodStats, loadCanteenStandings, toCanteen, toFood } from './queries'
import { STANDINGS_KEY } from './readKeys'

export async function fetchCatalog(viewerId, cache) {
  const shared = viewerId ? null : await fetchPublicCatalog()
  if (shared) {
    return {
      canteens: shared.canteens.map(toCanteen),
      foods: shared.foods.map(toFood),
      expiresAt: Date.now() + shared.ttlMs,
    }
  }
  const startedAt = Date.now()
  const [canteens, foods] = await Promise.all([loadCanteenStandings(cache), fetchFoodStats()])
  return { canteens, foods, expiresAt: Math.min(startedAt + QUERY_MAX_AGE, cache.expiresAt(STANDINGS_KEY) ?? Infinity) }
}

export async function fetchPlatesToday(dayStart) {
  const result = await supabase.from('posts').select('id', { count: 'exact', head: true })
    .not('food_id', 'is', null).gte('created_at', new Date(dayStart).toISOString())
  if (result.error) throw result.error
  return result.count ?? 0
}
