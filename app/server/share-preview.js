import { CANTEEN_REPORT_TITLES } from '../src/lib/canteenReports.js'
import { readPhotoPath } from '../supabase/functions/photo/serve.mjs'

const PREVIEW_CLIENT = /bot|crawl|slurp|spider|facebookexternalhit|whatsapp|telegram|discord|preview|embedly|pinterest|reddit|linkedin|skype|vkshare/i
const POST_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const CANTEEN_ID = /^[a-z0-9-]{1,128}$/
const TIMEOUT_MS = 1800
const siteDescription = 'See what’s on the plate at University of Moratuwa canteens.'

export function previewRoute(pathname) {
  const match = /^\/(posts|canteens)\/([^/]+)\/?$/.exec(pathname)
  if (!match) return null
  const [, section, id] = match
  const isPost = section === 'posts'
  if (!(isPost ? POST_ID : CANTEEN_ID).test(id)) return null
  return { id, isPost, path: `/${section}/${id}` }
}

export function isPreviewRequest(request) {
  // Ordinary browser navigations can load the app shell without waiting on Supabase.
  // An unfurl service may have an unrecognized user agent or send no user agent at all.
  return request.method === 'GET' && (request.headers.get('Sec-Fetch-Mode') !== 'navigate'
    || PREVIEW_CLIENT.test(request.headers.get('User-Agent') ?? ''))
}

function escaped(value) {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch])
}

function injectMeta(html, { title, description, image, url }) {
  return html
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+property="og:(?:title|description|image|url)"[^>]*>/gi, '')
    .replace(/<meta\s+name="(?:description|twitter:title|twitter:description|twitter:image)"[^>]*>/gi, '')
    .replace(/<\/head>/i, () => [
      `<title>${escaped(title)}</title>`,
      `<meta name="description" content="${escaped(description)}">`,
      `<meta property="og:title" content="${escaped(title)}">`,
      `<meta property="og:description" content="${escaped(description)}">`,
      `<meta property="og:image" content="${escaped(image)}">`,
      `<meta property="og:url" content="${escaped(url)}">`,
      `<meta name="twitter:title" content="${escaped(title)}">`,
      `<meta name="twitter:description" content="${escaped(description)}">`,
      `<meta name="twitter:image" content="${escaped(image)}">`,
      '</head>',
    ].join('\n'))
}

const clean = value => (value ?? '').trim().replace(/^["']|["']$/g, '').trim()

async function readPreviewData(env, route, origin) {
  const project = clean(env.VITE_SUPABASE_URL).replace(/\/+$/, '')
  const key = clean(env.VITE_SUPABASE_ANON_KEY)
  if (!project || !key) return null
  const signal = AbortSignal.timeout(TIMEOUT_MS)

  async function readFirst(table, params) {
    try {
      const url = new URL(`${project}/rest/v1/${table}`)
      url.search = new URLSearchParams({ ...params, limit: '1' })
      const response = await fetch(url, {
        headers: { apikey: key, Accept: 'application/json' },
        // Do not forward the API key to a redirect. This compatibility date
        // supports manual redirects, which the non-success check rejects.
        redirect: 'manual',
        signal,
      })
      if (!response.ok) {
        await response.body?.cancel()
        return null
      }
      const rows = await response.json()
      return Array.isArray(rows) ? rows[0] : null
    } catch {
      return null
    }
  }

  function imageUrl(path) {
    if (typeof path !== 'string') return null
    const url = env.PHOTO_OBJECTS ? new URL('/api/photo', origin) : new URL(`${project}/functions/v1/photo`)
    url.searchParams.set('path', path)
    return readPhotoPath(url) ? url.href : null
  }

  if (route.isPost) {
    const row = await readFirst('posts', {
      id: `eq.${route.id}`,
      select: 'caption,photo_path,report_type,report_other,food:foods(name),canteen:canteens!posts_canteen_id_fkey(name)',
    })
    if (!row) return null
    const reportType = row.report_other ? 'other' : row.report_type
    const name = CANTEEN_REPORT_TITLES[reportType] || row.food?.name || 'Plate'
    return {
      title: [name, row.canteen?.name, 'MoraPlates'].filter(Boolean).join(' · '),
      description: row.caption?.trim() || 'See this post on MoraPlates.',
      image: imageUrl(row.photo_path),
    }
  }

  const canteen = await readFirst('canteen_standings', {
    id: `eq.${route.id}`,
    select: 'name,location,known_for,primary_photo_path,photo_path',
  })
  if (!canteen) return null
  let image = imageUrl(canteen.primary_photo_path)
  if (!image) {
    const photo = await readFirst('canteen_photos', {
      canteen_id: `eq.${route.id}`,
      select: 'photo_path',
      order: 'created_at.desc,id.desc',
    })
    image = imageUrl(photo?.photo_path) ?? imageUrl(canteen.photo_path)
  }
  return {
    title: `${canteen.name} · MoraPlates`,
    description: [canteen.known_for && `Known for ${canteen.known_for}`, canteen.location].filter(Boolean).join(' · ')
      || 'Campus canteen on MoraPlates.',
    image,
  }
}

export async function renderSharePreview(asset, request, route, env) {
  const headers = new Headers(asset.headers)
  headers.append('Vary', 'Sec-Fetch-Mode, User-Agent')
  const shell = () => new Response(asset.body, { status: asset.status, headers })
  if (!isPreviewRequest(request) || !asset.ok || !asset.headers.get('Content-Type')?.includes('text/html')) return shell()

  const origin = new URL(request.url).origin
  const [html, data] = await Promise.all([
    asset.clone().text().catch(() => null),
    readPreviewData(env, route, origin).catch(() => null),
  ])
  if (html === null) return shell()
  const meta = {
    title: data?.title || 'MoraPlates',
    description: data?.description || siteDescription,
    image: data?.image || new URL('/icons/icon-512.png', origin).href,
    url: new URL(route.path, origin).href,
  }
  // Asset compression and validators describe the original, unmodified shell.
  for (const name of ['Content-Encoding', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) {
    headers.delete(name)
  }
  headers.set('Cache-Control', 'no-store')
  return new Response(injectMeta(html, meta), { status: asset.status, headers })
}
