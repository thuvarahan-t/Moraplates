const beaconUrl = typeof import.meta !== 'undefined' ? import.meta.env.VITE_ERROR_BEACON_URL : ''

function send(payload) {
  if (!beaconUrl || typeof navigator === 'undefined') return
  try {
    const body = JSON.stringify({ ...payload, href: location.href, ts: Date.now() })
    if (navigator.sendBeacon) {
      navigator.sendBeacon(beaconUrl, new Blob([body], { type: 'application/json' }))
      return
    }
    fetch(beaconUrl, { method: 'POST', body, headers: { 'Content-Type': 'application/json' }, keepalive: true }).catch(() => {})
  } catch { /* ignore */ }
}

export function reportError(error, extra = {}) {
  const message = error?.message || String(error || 'Unknown error')
  send({ type: 'error', message, stack: error?.stack, ...extra })
}

export function reportMetric(name, value, extra = {}) {
  send({ type: 'metric', name, value, ...extra })
}

export function registerErrorBeacon() {
  if (typeof window === 'undefined' || !beaconUrl) return
  addEventListener('error', event => {
    reportError(event.error || event.message, { source: 'window.onerror' })
  })
  addEventListener('unhandledrejection', event => {
    reportError(event.reason, { source: 'unhandledrejection' })
  })
  // Optional: set VITE_ERROR_BEACON_URL to collect errors. Metrics require a beacon endpoint only.
  if (typeof PerformanceObserver === 'function') {
    try {
      const observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (entry.entryType === 'largest-contentful-paint') reportMetric('LCP', entry.startTime)
        }
      })
      observer.observe({ type: 'largest-contentful-paint', buffered: true })
    } catch { /* ignore unsupported observers */ }
  }
}
