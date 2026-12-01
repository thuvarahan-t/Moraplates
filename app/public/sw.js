// Vite injects the build ID and its emitted files. API and remote requests use the network.
const BUILD = /* @moraplates-build */ null
const SHELL = `moraplates-shell-${BUILD?.id}`
const ASSETS = new Set(BUILD?.assets)
const PRECACHE = new Set(BUILD?.boot)
const SHARE_CACHE = 'moraplates-share-inbox'
const SHARE_TTL = 15 * 60_000
const MAX_PHOTO_BYTES = 100 * 1024 * 1024

async function pruneSharedPhotos(cache) {
  const cutoff = Date.now() - SHARE_TTL
  for (const entry of await cache.keys()) {
    const receivedAt = Number(new URL(entry.url).pathname.split('/').at(-1).split('-', 1)[0])
    if (receivedAt < cutoff) await cache.delete(entry)
  }
}

async function receiveSharedPhoto(request) {
  const destination = new URL('/', self.location.origin)
  try {
    const fetchSite = request.headers.get('Sec-Fetch-Site')
    if (fetchSite === 'cross-site' || fetchSite === 'same-site') throw new Error('External form')
    const contentType = request.headers.get('Content-Type')
    if (!/^multipart\/form-data\s*;/i.test(contentType ?? '') || !request.body) throw new Error('Missing photo')
    let bytes = 0
    const body = request.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        bytes += chunk.byteLength
        if (bytes > MAX_PHOTO_BYTES + 64 * 1024) throw new Error('Photo too large')
        controller.enqueue(chunk)
      },
    }))
    const fields = await new Response(body, { headers: { 'Content-Type': contentType } }).formData()
    const [photo, ...others] = fields.getAll('photo')
    const looksLikePhoto = photo instanceof File && (photo.type.startsWith('image/')
      || /\.(?:jpe?g|jfif|png|gif|webp|avif|bmp|hei[cf])$/i.test(photo.name))
    if (!looksLikePhoto || others.length || !photo.size || photo.size > MAX_PHOTO_BYTES) throw new Error('Invalid photo')
    const token = `${Date.now()}-${crypto.randomUUID()}`
    const cache = await caches.open(SHARE_CACHE)
    await pruneSharedPhotos(cache)
    await cache.put(new URL(`/share-photo/${token}`, self.location.origin).href, new Response(photo, {
      headers: { 'Content-Type': photo.type, 'X-Photo-Name': encodeURIComponent(photo.name) },
    }))
    destination.searchParams.set('shared-photo', token)
  } catch {
    destination.searchParams.set('shared-photo', 'error')
  }
  return Response.redirect(destination, 303)
}

function matchesAssetType(path, response) {
  if (!response.ok || response.redirected) return false
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (path === '/') return type === 'text/html'
  if (path.endsWith('.webmanifest')) return type === 'application/manifest+json' || type === 'application/json'
  if (/\.[cm]?js$/.test(path)) return /^(?:text|application)\/(?:x-)?(?:javascript|ecmascript)$/.test(type)
  if (path.endsWith('.css')) return type === 'text/css'
  if (/\.(?:png|svg|webp|ico|jpe?g|avif|gif)$/.test(path)) return type?.startsWith('image/')
  if (/\.woff2?$/.test(path)) return type?.startsWith('font/') || type === 'application/font-woff'
  return false
}

async function installShell() {
  const cache = await caches.open(SHELL)
  try {
    const files = await Promise.all([...PRECACHE].map(async path => {
      const response = await fetch(path, { cache: ASSETS.has(path) ? 'default' : 'reload' })
      if (!matchesAssetType(path, response)) throw new Error(`Invalid precache response for ${path}`)
      if (path === '/' && !(await response.clone().text()).includes(BUILD.id)) throw new Error('App shell build changed during installation')
      return [path, response]
    }))
    for (const [path, response] of files) await cache.put(path, response)
  } catch (error) {
    await caches.delete(SHELL)
    throw error
  }
}

self.addEventListener('install', event => {
  if (BUILD) event.waitUntil(installShell())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key === SHARE_CACHE) await caches.open(key).then(pruneSharedPhotos).catch(() => {})
      else if (key.startsWith('moraplates-') && key !== SHELL) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

// The page asks a waiting worker to take over when the person taps "Update".
self.addEventListener('message', event => {
  if (event.data === 'skip-waiting') self.skipWaiting()
})

const PUSH_MESSAGES = {
  follow: 'Someone followed you.',
  like: 'Someone liked your post.',
  reply: 'Someone replied to your comment.',
}
const PUSH_PATH = /^\/(?:u|posts)\/[0-9a-f-]{36}(?:\?comment=[0-9a-f-]{36})?$/i

function notificationPath(path) {
  return typeof path === 'string' && PUSH_PATH.test(path) ? path : '/'
}

self.addEventListener('push', event => {
  let payload
  try { payload = event.data?.json() } catch { /* Show a generic notification for an unreadable payload. */ }
  const kind = payload?.kind
  event.waitUntil(self.registration.showNotification('MoraPlates', {
    body: Object.hasOwn(PUSH_MESSAGES, kind) ? PUSH_MESSAGES[kind] : 'You have a new notification.',
    icon: '/icons/icon-192.png',
    tag: /^\d+$/.test(payload?.id) ? `moraplates-${payload.id}` : 'moraplates',
    data: { path: notificationPath(payload?.path) },
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const destination = new URL(notificationPath(event.notification.data?.path), self.location.origin).href
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = windows.find(client => client.url === destination) || windows.find(client => client.focused) || windows[0]
    if (existing) {
      const target = existing.url === destination ? existing : await existing.navigate(destination).catch(() => null)
      if (target) return target.focus()
    }
    return self.clients.openWindow(destination)
  })())
})

async function networkFirst(request, fallbackPath) {
  try {
    return await fetch(request)
  } catch {
    const cache = await caches.open(SHELL).catch(() => null)
    const fallback = await cache?.match(fallbackPath).catch(() => undefined)
    return fallback ?? Response.error()
  }
}

function cacheFirstAsset(event, path) {
  const result = (async () => {
    const cache = await caches.open(SHELL).catch(() => null)
    const hit = await cache?.match(path).catch(() => undefined)
    if (hit) return { response: hit }
    const response = await fetch(event.request)
    const saved = cache && matchesAssetType(path, response)
      ? cache.put(path, response.clone()) : undefined
    return { response, saved }
  })()
  event.respondWith(result.then(({ response }) => response))
  event.waitUntil(result.then(({ saved }) => saved).catch(() => {}))
}

self.addEventListener('fetch', event => {
  const { request } = event
  if (!BUILD) return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (request.method === 'POST' && request.mode === 'navigate' && url.pathname === '/share-photo') {
    event.respondWith(receiveSharedPhoto(request))
    return
  }
  if (request.method !== 'GET' || /^\/api(?:\/|$)/.test(url.pathname)) return

  if (ASSETS.has(url.pathname) || (url.pathname !== '/' && PRECACHE.has(url.pathname))) {
    if (url.search || request.headers.has('range') || request.headers.has('authorization')) return
    if (ASSETS.has(url.pathname)) cacheFirstAsset(event, url.pathname)
    else event.respondWith(networkFirst(request, url.pathname))
  } else if (request.mode === 'navigate' && !url.pathname.startsWith('/assets/')) {
    event.respondWith(networkFirst(request, '/'))
  }
})
