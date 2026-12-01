import { createAssistantFetchHandler } from './assistant-handler.js'
import { createPhotoRedirectFetchHandler } from './photo-redirect.js'
import { createPublicCatalogReader } from './public-catalog.js'

const handlersByEnv = new WeakMap()
const noStore = { 'Cache-Control': 'no-store' }
const BOT_UA = /bot|crawl|slurp|spider|facebookexternalhit|whatsapp|telegram|discord|preview|embedly|quora|pinterest|reddit|linkedin|skype|vkshare|twitterbot|slackbot/i
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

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

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch])
}

function injectMeta(html, { title, description, image, url }) {
  const tags = [
    `<title>${esc(title)}</title>`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta name="description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    image ? `<meta property="og:image" content="${esc(image)}">` : '',
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(description)}">`,
    image ? `<meta name="twitter:image" content="${esc(image)}">` : '',
  ].filter(Boolean).join('\n')
  return html
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+property="og:(?:title|description|image|url)"[^>]*>/gi, '')
    .replace(/<meta\s+name="(?:description|twitter:title|twitter:description|twitter:image)"[^>]*>/gi, '')
    .replace(/<\/head>/i, `${tags}\n</head>`)
}

async function supabaseGet(env, path) {
  const base = env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '')
  const key = env.VITE_SUPABASE_ANON_KEY?.trim()
  if (!base || !key) return null
  const response = await fetch(`${base}/rest/v1/${path}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' },
  })
  if (!response.ok) return null
  return response.json()
}

async function shareMetaFor(request, env, pathname) {
  const origin = new URL(request.url).origin
  const postMatch = pathname.match(/^\/posts\/([0-9a-f-]{36})$/i)
  if (postMatch && UUID.test(postMatch[1])) {
    const rows = await supabaseGet(env, `posts?id=eq.${postMatch[1]}&select=caption,photo_path,foods(name),canteens(name)&limit=1`)
    const row = Array.isArray(rows) ? rows[0] : null
    if (!row) return null
    const food = row.foods?.name || 'Plate'
    const canteen = row.canteens?.name
    const title = `${food}${canteen ? ` · ${canteen}` : ''} · MoraPlates`
    const description = row.caption?.trim() || `See ${food} on MoraPlates.`
    const image = row.photo_path ? `${origin}/api/photo?path=${encodeURIComponent(row.photo_path)}` : `${origin}/icons/icon-512.png`
    return { title, description, image, url: `${origin}${pathname}` }
  }
  const canteenMatch = pathname.match(/^\/canteens\/([^/]+)$/i)
  if (canteenMatch) {
    const id = decodeURIComponent(canteenMatch[1])
    const rows = await supabaseGet(env, `canteens?id=eq.${encodeURIComponent(id)}&select=name,location,known_for,photo_path&limit=1`)
    const row = Array.isArray(rows) ? rows[0] : null
    if (!row) return null
    const title = `${row.name} · MoraPlates`
    const description = [row.known_for && `Known for ${row.known_for}`, row.location].filter(Boolean).join(' · ')
      || 'Campus canteen on MoraPlates.'
    const image = row.photo_path ? `${origin}/api/photo?path=${encodeURIComponent(row.photo_path)}` : `${origin}/icons/icon-512.png`
    return { title, description, image, url: `${origin}${pathname}` }
  }
  return null
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const { pathname } = url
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

    const shell = await env.ASSETS.fetch(new Request(new URL('/', url), request))
    const ua = request.headers.get('user-agent') || ''
    if (!BOT_UA.test(ua) || request.method !== 'GET') return shell

    try {
      const meta = await shareMetaFor(request, env, pathname)
      if (!meta) return shell
      const html = await shell.text()
      return new Response(injectMeta(html, meta), {
        status: shell.status,
        headers: new Headers({
          ...Object.fromEntries(shell.headers),
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=120',
        }),
      })
    } catch {
      return shell
    }
  },
}
