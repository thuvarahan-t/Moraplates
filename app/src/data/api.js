import { supabase } from '../lib/supabase'
import { QUERY_MAX_AGE } from './queryCache'
import { fetchFoodStats, loadCanteenStandings, toCanteen, toFood } from './queries'
import { STANDINGS_KEY } from './readKeys'

export async function fetchCatalog(cache) {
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
