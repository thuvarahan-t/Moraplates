import { createAssistantFetchHandler } from './assistant-handler.js'
import { createPhotoRedirectFetchHandler } from './photo-redirect.js'
import { createPublicCatalogReader } from './public-catalog.js'
import { isPreviewRequest, previewRoute, renderSharePreview } from './share-preview.js'

const handlersByEnv = new WeakMap()
const noStore = { 'Cache-Control': 'no-store' }

function createHandlers(env) {
  const readCatalog = createPublicCatalogReader(env)
  const mode = env.PUBLIC_CATALOG_CACHE
  const loadCatalog = async ({ request, ctx, timing }) => {
    const start = Date.now()
    const result = await readCatalog({
      origin: new URL(request.url).origin,
      cache: globalThis.caches?.default,
      waitUntil: ctx ? promise => ctx.waitUntil(promise) : undefined,
    })
    timing.value = `catalog;dur=${Date.now() - start};desc="${result.outcome}"`
    return result
  }
  const ask = createAssistantFetchHandler(env, {
    loadCatalog: mode === 'helena' || mode === 'all'
      ? async context => (await loadCatalog(context)).snapshot
      : undefined,
  })
  return {
    '/api/ask': async (request, ctx) => {
      const timing = {}
      const response = await ask(request, { request, ctx, timing })
      if (timing.value) response.headers.set('Server-Timing', timing.value)
      return response
    },
    '/api/photo': createPhotoRedirectFetchHandler(env),
    '/api/catalog': async (request, ctx) => {
      if (mode !== 'all') return Response.json({ error: 'Route not found.' }, { status: 404, headers: noStore })
      if (request.method !== 'GET') {
        return Response.json({ error: 'Use GET for the catalog.' }, { status: 405, headers: { ...noStore, Allow: 'GET' } })
      }
      const timing = {}
      const { snapshot, ttlMs, projectUrl } = await loadCatalog({ request, ctx, timing })
      const headers = { ...noStore, 'Server-Timing': timing.value }
      if (!snapshot || ttlMs <= 0) {
        return Response.json({ error: 'Catalog temporarily unavailable.' }, { status: 503, headers })
      }
      return Response.json({
        canteens: snapshot.canteens, foods: snapshot.foods, observedAt: snapshot.observedAt, ttlMs, projectUrl,
      }, { headers })
    },
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const { pathname } = url
    if (pathname === '/share-photo' && request.method === 'POST') {
      return new Response(null, { status: 303, headers: { ...noStore, Location: '/?shared-photo=update' } })
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      let handlers = handlersByEnv.get(env)
      if (!handlers) {
        handlers = createHandlers(env)
        handlersByEnv.set(env, handlers)
      }
      if (Object.hasOwn(handlers, pathname)) return handlers[pathname](request, ctx)
      return Response.json({ error: 'Route not found.' }, { status: 404, headers: noStore })
    }
    // Existing files bypass the Worker. Only unmatched app routes receive the SPA shell.
    if ((request.method !== 'GET' && request.method !== 'HEAD') || pathname.startsWith('/assets/')
      || pathname.startsWith('/icons/') || pathname === '/sw.js' || pathname === '/manifest.webmanifest'
      || pathname === '/favicon.svg') {
      return new Response(null, { status: 404, headers: noStore })
    }
    const shell = new Request(new URL('/', url), request)
    const route = previewRoute(pathname)
    if (route && isPreviewRequest(request)) {
      for (const header of ['If-None-Match', 'If-Modified-Since', 'If-Range', 'Range']) shell.headers.delete(header)
    }
    const asset = await env.ASSETS.fetch(shell)
    return route ? renderSharePreview(asset, request, route, env) : asset
  },
}
