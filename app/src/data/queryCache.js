export const queryKey = (resource, ...args) => `${resource}:${JSON.stringify(args)}`
export const QUERY_MAX_AGE = 30_000

/** Short-lived reads for the current account. Each key shares one in-flight request. */
export function createQueryCache(maxAge = QUERY_MAX_AGE, maxEntries = 64) {
  const entries = new Map()
  const requests = new Map()
  const observers = new Map()

  const isFresh = entry => entry?.expiresAt > Date.now()

  function load(key, loader, { expiresAt } = {}) {
    if (requests.has(key)) return requests.get(key)
    const cached = entries.get(key)
    if (cached) {
      entries.delete(key)
      entries.set(key, cached)
      if (isFresh(cached)) return Promise.resolve(cached.data)
    }

    const pending = Promise.resolve().then(loader).then(data => {
      if (requests.get(key) === pending) {
        const deadline = Math.min(Date.now() + maxAge, expiresAt?.(data) ?? Infinity)
        entries.delete(key)
        entries.set(key, { data, expiresAt: deadline })
        if (entries.size > maxEntries) entries.delete(entries.keys().next().value)
      }
      return data
    }).finally(() => {
      if (requests.get(key) === pending) requests.delete(key)
    })
    requests.set(key, pending)
    return pending
  }

  function remove(key, refresh = true) {
    entries.delete(key)
    requests.delete(key)
    for (const listener of observers.get(key) ?? []) listener(refresh)
  }

  function invalidate(resources, refresh) {
    for (const key of new Set([...entries.keys(), ...requests.keys(), ...observers.keys()])) {
      if (!resources.length || resources.some(name => key === name || key.startsWith(`${name}:`))) remove(key, refresh)
    }
  }

  function subscribe(key, listener) {
    const listeners = observers.get(key) ?? new Set()
    listeners.add(listener)
    observers.set(key, listeners)
    return () => {
      listeners.delete(listener)
      if (!listeners.size) observers.delete(key)
    }
  }

  return {
    read: key => entries.get(key)?.data,
    expiresAt: key => entries.get(key)?.expiresAt,
    pending: key => requests.get(key),
    fresh: key => isFresh(entries.get(key)) ? entries.get(key).data : undefined,
    remove,
    load,
    invalidate: (...resources) => invalidate(resources, true),
    // Optimistic interactions already update the visible list. Invalidate on the next read.
    evict: (...resources) => invalidate(resources, false),
    subscribe,
  }
}
