import { supabaseUrl } from '../lib/supabase'

const MAX_AGE_MS = 30_000

/** A missing route or a timeout falls back to the normal Supabase read. */
export async function fetchPublicCatalog({ signal } = {}) {
  if (import.meta.env.VITE_PUBLIC_CATALOG_CACHE !== '1') return null
  const started = performance.now()
  try {
    const timeout = AbortSignal.timeout(2_500)
    const response = await fetch('/api/catalog', {
      credentials: 'omit', cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (!response.ok) return null
    const { canteens, foods, projectUrl, ttlMs } = await response.json()
    if (projectUrl !== supabaseUrl.replace(/\/+$/, '') || !Array.isArray(canteens) || !Array.isArray(foods)
      || !Number.isFinite(ttlMs)) return null
    // Subtract the whole round trip so browser reuse cannot extend the server's freshness window.
    const remaining = Math.floor(Math.min(MAX_AGE_MS, ttlMs) - (performance.now() - started))
    return remaining > 0 ? { canteens, foods, ttlMs: remaining } : null
  } catch {
    return null
  }
}
