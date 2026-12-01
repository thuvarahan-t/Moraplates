import { useCallback, useEffect, useRef, useState } from 'react'
import { usePost } from '../lib/post'
import { useAuth } from '../lib/auth'

/** Reuse recent data on navigation, and keep the last result visible during revalidation. */
export function useQuery(key, load, {
  enabled = true, initialData, expiresAt, refreshOnExpiry = false, hideExpired = false, refreshAt, revalidateOnFocus = true,
} = {}) {
  const { cache } = usePost()
  const { ready } = useAuth()
  const [state, setState] = useState(null)
  const active = useRef(null)
  active.current = { cache, key, load, expiresAt, refreshAt, enabled: enabled && ready }

  useEffect(() => {
    if (!ready || !enabled) return
    let request = 0
    let hasData = cache.read(key) !== undefined
    let timer
    const currentScope = () => active.current.enabled && active.current.cache === cache && active.current.key === key
    const visible = () => document.visibilityState !== 'hidden'
    const schedule = (data, deadline) => {
      clearTimeout(timer)
      const next = refreshOnExpiry ? deadline : active.current.refreshAt?.(data)
      if (next !== undefined && visible()) {
        timer = setTimeout(() => { if (visible()) refresh() }, Math.max(50, next - Date.now()))
      }
    }

    function refresh() {
      if (!currentScope()) return
      const current = ++request
      clearTimeout(timer)
      const fresh = cache.fresh(key)
      if (fresh !== undefined) {
        const deadline = cache.expiresAt(key)
        hasData = true
        setState({ cache, key, data: fresh, deadline })
        schedule(fresh, deadline)
        return
      }
      setState(previous => previous?.cache === cache && previous.key === key
        ? { ...previous, error: null }
        : { cache, key, data: cache.read(key), deadline: cache.expiresAt(key) })

      cache.load(key, active.current.load, { expiresAt: active.current.expiresAt }).then(data => {
        if (request !== current || !currentScope()) return
        const deadline = cache.expiresAt(key)
        hasData = data !== undefined
        setState({ cache, key, data, deadline })
        // An origin response can arrive after its freshness budget has elapsed.
        // Wait briefly before retrying to avoid a tight loop on poor connectivity.
        schedule(data, deadline === undefined ? undefined : Math.max(deadline, Date.now() + 500))
      }).catch(error => {
        if (request !== current || !currentScope()) return
        if (import.meta.env.DEV) console.error(error)
        setState(previous => ({ ...previous, error }))
      })
    }

    function refreshWhenVisible() {
      if (!visible()) return
      const fresh = cache.fresh(key)
      if (fresh === undefined && !cache.pending(key)) refresh()
      else schedule(fresh, cache.expiresAt(key))
    }

    const unsubscribe = cache.subscribe(key, revalidate => {
      if (revalidate || !hasData) refresh()
      else request++
    })
    refresh()
    if (revalidateOnFocus) {
      document.addEventListener('visibilitychange', refreshWhenVisible)
      window.addEventListener('focus', refreshWhenVisible)
      window.addEventListener('online', refreshWhenVisible)
    }
    return () => {
      request++
      clearTimeout(timer)
      unsubscribe()
      document.removeEventListener('visibilitychange', refreshWhenVisible)
      window.removeEventListener('focus', refreshWhenVisible)
      window.removeEventListener('online', refreshWhenVisible)
    }
  }, [cache, key, enabled, ready, refreshOnExpiry, revalidateOnFocus])

  const reload = useCallback(() => {
    cache.remove(key)
  }, [cache, key])
  const result = state?.cache === cache && state.key === key ? state : null
  const cached = enabled && ready ? (hideExpired ? cache.fresh(key) : cache.read(key)) : undefined
  const resultData = hideExpired && !(result?.deadline > Date.now()) ? undefined : result?.data
  const value = cached !== undefined ? cached : resultData !== undefined && enabled && ready ? resultData : initialData
  const data = refreshAt?.(value) <= Date.now() ? initialData : value
  const error = enabled && data === undefined ? result?.error ?? null : null
  const loading = enabled && data === undefined && !error
  return { data, loading, error, reload }
}
