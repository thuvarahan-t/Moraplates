const MAX_AGE_MS = 30_000
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const STATE_TIMEOUT_MS = 1200
const SNAPSHOT_TIMEOUT_MS = 1800

const revision = value => typeof value === 'string' && /^\d+$/.test(value)
const voteBoundary = state => Date.parse(`${state.voteWeek}T08:00:00+05:30`) + WEEK_MS
const validState = state => state && revision(state.visibilityRevision) && revision(state.catalogRevision)
  && /^\d{4}-\d{2}-\d{2}$/.test(state.voteWeek) && Number.isFinite(voteBoundary(state))
const sameState = (left, right) => left.visibilityRevision === right.visibilityRevision
  && left.catalogRevision === right.catalogRevision && left.voteWeek === right.voteWeek

function expiresAt(snapshot) {
  const observed = Date.parse(snapshot.observedAt)
  let expiry = Math.min(observed + MAX_AGE_MS, voteBoundary(snapshot))
  for (const row of snapshot.canteens) {
    for (const value of [row.reported_closed_until, row.reported_closed_today_until, row.reported_open_until]) {
      const boundary = Date.parse(value)
      if (boundary > observed) expiry = Math.min(expiry, boundary)
    }
  }
  return expiry
}

function validSnapshot(snapshot) {
  return validState(snapshot) && Array.isArray(snapshot.canteens) && Array.isArray(snapshot.foods)
    && Number.isFinite(Date.parse(snapshot.observedAt))
}

function cacheKey(origin, project, state) {
  const key = new URL('/_moraplates_cache/catalog', origin)
  key.search = new URLSearchParams({
    cacheSchema: '1', project,
    visibility: state.visibilityRevision, catalog: state.catalogRevision, week: state.voteWeek,
  })
  return new Request(key)
}

/** Keep shared catalog data in the edge cache and run the authorization-independent revision read first. */
export function createPublicCatalogReader(env, { fetchImpl = fetch, now = Date.now } = {}) {
  const projectUrl = env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '')
  const anonKey = env.VITE_SUPABASE_ANON_KEY?.trim()
  const unavailable = { outcome: 'bypass', snapshot: null }

  async function rpc(name, timeout) {
    const response = await fetchImpl(`${projectUrl}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: anonKey, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: '{}',
      signal: AbortSignal.timeout(timeout),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return null
    }
    return response.json()
  }

  return async ({ origin, cache, waitUntil }) => {
    if (!projectUrl || !anonKey) return unavailable
    const ttl = snapshot => Math.max(0, Math.min(MAX_AGE_MS, expiresAt(snapshot) - now()))
    const state = await rpc('catalog_cache_state', STATE_TIMEOUT_MS).catch(() => null)
    if (!validState(state)) return unavailable

    if (cache) {
      try {
        const key = cacheKey(origin, projectUrl, state)
        const entry = await cache.match(key)
        const snapshot = await entry?.json()
        if (validSnapshot(snapshot) && sameState(snapshot, state)) {
          const ttlMs = ttl(snapshot)
          if (ttlMs > 0) return { outcome: 'hit', snapshot, ttlMs, projectUrl }
        }
      } catch {
        // A failed lookup can still use a fresh database snapshot below.
      }
    }

    const snapshot = await rpc('public_catalog_snapshot', SNAPSHOT_TIMEOUT_MS).catch(() => null)
    if (!validSnapshot(snapshot)) return unavailable
    const ttlMs = ttl(snapshot)
    if (ttlMs === 0) return unavailable
    if (cache && ttlMs >= 1000) {
      // The snapshot may be newer than the initial revision read if a write committed during the miss.
      const write = async () => {
        const remaining = Math.floor(ttl(snapshot) / 1000)
        if (remaining > 0) {
          await cache.put(cacheKey(origin, projectUrl, snapshot), Response.json(snapshot, {
            headers: { 'Cache-Control': `public, max-age=${remaining}` },
          }))
        }
      }
      const pending = write().catch(() => {})
      if (waitUntil) waitUntil(pending)
      else await pending
    }
    return { outcome: 'miss', snapshot, ttlMs: ttl(snapshot), projectUrl }
  }
}
