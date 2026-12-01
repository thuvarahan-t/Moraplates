import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createAssistantFetchHandler } from '../../server/assistant-handler.js'
import worker from '../../server/cloudflare-worker.js'

const env = {
  VITE_SUPABASE_URL: 'https://test.supabase.example',
  VITE_SUPABASE_ANON_KEY: 'publishable-test-key',
  GEMINI_API_KEY: 'gemini-test-key',
}

function request(path, options) {
  return new Request(`https://moraplates.live${path}`, options)
}

function shareAsset(onFetch = () => {}) {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  return { fetch(input) {
    onFetch(input)
    return new Response(html, { headers: {
      'Content-Type': 'text/html',
      'Cache-Control': 'public, max-age=0, must-revalidate',
      ETag: '"html-hash"',
    } })
  } }
}

test('Cloudflare Worker serves API routes separately from SPA assets', async () => {
  const delegated = []
  const bindings = {
    ...env,
    ASSETS: { fetch(input) {
      delegated.push(new URL(input.url).pathname)
      return new Response('app shell')
    } },
  }

  const ask = await worker.fetch(request('/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Hello' }),
  }), bindings)
  assert.equal(ask.status, 401)
  assert.equal(ask.headers.get('cache-control'), 'no-store')
  assert.equal((await ask.json()).code, 'unauthorized')

  const path = encodeURIComponent('11111111-1111-4111-8111-111111111111/test.jpg')
  const photo = await worker.fetch(request(`/api/photo?path=${path}`, { method: 'HEAD' }), bindings)
  assert.equal(photo.status, 307)
  assert.equal(photo.headers.get('cache-control'), 'private, no-store')
  assert.equal(photo.headers.get('location'), `${env.VITE_SUPABASE_URL}/functions/v1/photo?path=${path}`)
  assert.equal(await photo.text(), '')
  assert.equal((await worker.fetch(request('/api/photo?path=../test.jpg'), bindings)).status, 400)
  assert.equal((await worker.fetch(request('/api/unknown'), bindings)).status, 404)
  assert.equal((await worker.fetch(request('/api/catalog'), bindings)).status, 404)

  const staleShare = await worker.fetch(request('/share-photo', { method: 'POST' }), bindings)
  assert.equal(staleShare.status, 303)
  assert.equal(staleShare.headers.get('location'), '/?shared-photo=update')
  assert.equal(staleShare.headers.get('cache-control'), 'no-store')

  for (const [path, options] of [['/assets/missing.js'], ['/assets/missing.js', { headers: { 'Sec-Fetch-Mode': 'navigate' } }], ['/sw.js']]) {
    const missing = await worker.fetch(request(path, options), bindings)
    assert.equal(missing.status, 404)
    assert.equal(missing.headers.get('cache-control'), 'no-store')
  }

  assert.equal(await (await worker.fetch(request('/canteens/it'), bindings)).text(), 'app shell')
  assert.deepEqual(delegated, ['/'])
})

test('Helena accepts streamed Fetch bodies and rejects bytes over the request cap before auth', async () => {
  const upstreams = []
  const ask = createAssistantFetchHandler(env, { fetchImpl: async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer student.token')
    upstreams.push(new URL(url).pathname)
    if (url.endsWith('/user')) return Response.json({ id: 'student-id', email: 'student@uom.lk' })
    return Response.json('active')
  } })

  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer student.token' }
  const large = await ask(request('/api/ask', {
    method: 'POST', headers, body: JSON.stringify({ question: 'Hi', padding: 'x'.repeat(48 * 1024) }),
  }))
  assert.equal(large.status, 400)
  assert.deepEqual(upstreams, [])

  const bytes = new TextEncoder().encode(JSON.stringify({ question: 'வணக்கம்' }))
  const body = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const greeting = await ask(request('/api/ask', { method: 'POST', headers, body, duplex: 'half' }))
  assert.equal(greeting.status, 200)
  assert.match((await greeting.json()).answer, /வணக்கம்/)
  assert.deepEqual(upstreams, ['/auth/v1/user', '/rest/v1/rpc/account_access_status'])
})

test('a post link expands to its own photo and escaped caption for an unfurl', async t => {
  const id = '11111111-1111-4111-8111-111111111111'
  const image = `${id}/test.webp`
  const upstream = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.pathname, '/rest/v1/posts')
    assert.equal(url.searchParams.get('id'), `eq.${id}`)
    assert.equal(options.headers.apikey, env.VITE_SUPABASE_ANON_KEY)
    assert.equal(options.headers.Authorization, undefined)
    return Response.json([{
      photo_path: image, caption: 'Fresh $& <rice> & curry "today"',
      food: { name: 'Rice' }, canteen: { name: 'Goda' },
    }])
  })
  const bindings = { ...env, ASSETS: shareAsset(input => {
    assert.equal(input.headers.get('if-none-match'), null)
    assert.equal(input.headers.get('range'), null)
  }) }
  const response = await worker.fetch(request(`/posts/${id}?comment=one`, {
    headers: { 'User-Agent': 'WhatsApp', 'If-None-Match': '"html-hash"', Range: 'bytes=0-90' },
  }), bindings)
  const html = await response.text()
  assert.match(html, /<meta property="og:title" content="Rice · Goda · MoraPlates">/)
  assert.match(html, /Fresh \$&amp; &lt;rice&gt; &amp; curry &quot;today&quot;/)
  const imageUrl = `${env.VITE_SUPABASE_URL}/functions/v1/photo?path=${encodeURIComponent(image)}`
  assert.ok(html.includes(`<meta property="og:image" content="${imageUrl}">`))
  assert.ok(html.includes(`<meta name="twitter:image" content="${imageUrl}">`))
  assert.ok(html.includes(`<meta property="og:url" content="https://moraplates.live/posts/${id}">`))
  assert.equal(response.headers.get('etag'), null)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(upstream.mock.callCount(), 1)
})

test('Other report previews use the marker without requiring a new report type', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    assert.match(url.searchParams.get('select'), /\breport_other\b/)
    return Response.json([{ report_type: 'food_issue', report_other: true, caption: 'The tap is broken' }])
  })
  const response = await worker.fetch(request('/posts/11111111-1111-4111-8111-111111111111'), {
    ...env, ASSETS: shareAsset(),
  })
  assert.match(await response.text(), /og:title" content="Other issue report/)
})

test('share previews use the gated Worker image URL when R2 is configured', async t => {
  const id = '11111111-1111-4111-8111-111111111111'
  const image = `${id}/test.webp`
  const version = '1'.repeat(32)
  const upstream = t.mock.method(globalThis, 'fetch', async url => {
    if (new URL(url).pathname === '/rest/v1/posts') return Response.json([{ photo_path: image }])
    assert.equal(new URL(url).pathname, '/rest/v1/rpc/photo_source_version')
    return Response.json(version)
  })
  const bytes = Uint8Array.of(1, 2, 3)
  const bindings = { ...env, ASSETS: shareAsset(), PHOTO_OBJECTS: {
    async get(key) {
      assert.equal(key, `${version}/${image}`)
      return { size: bytes.length, httpMetadata: { contentType: 'image/webp' }, body: new Response(bytes).body }
    },
  } }
  const response = await worker.fetch(request(`/posts/${id}`), bindings)
  const html = await response.text()
  const photo = new URL(`/api/photo?path=${encodeURIComponent(image)}`, 'https://moraplates.live')
  assert.ok(html.includes(`<meta property="og:image" content="${photo}">`))
  assert.ok(html.includes(`<meta name="twitter:image" content="${photo}">`))
  const imageResponse = await worker.fetch(new Request(photo), bindings)
  assert.equal(imageResponse.status, 200)
  assert.equal(imageResponse.headers.get('Location'), null)
  assert.deepEqual(new Uint8Array(await imageResponse.arrayBuffer()), bytes)
  assert.equal(upstream.mock.callCount(), 2)
})

test('canteen links prefer a selected public cover, then the public gallery', async t => {
  const owner = '11111111-1111-4111-8111-111111111111'
  const cover = `${owner}/cover.jpg`
  const gallery = `${owner}/gallery.png`
  const upstream = t.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname === '/rest/v1/canteen_standings') return Response.json([{
      name: 'Goda', location: 'Campus', primary_photo_path: url.searchParams.get('id') === 'eq.goda' ? cover : null,
    }])
    assert.equal(url.pathname, '/rest/v1/canteen_photos')
    assert.equal(url.searchParams.get('canteen_id'), 'eq.wala')
    assert.equal(url.searchParams.get('order'), 'created_at.desc,id.desc')
    return Response.json([{ photo_path: gallery }])
  })
  const bindings = { ...env, ASSETS: shareAsset() }
  const first = await worker.fetch(request('/canteens/goda'), bindings)
  assert.ok((await first.text()).includes(`path=${encodeURIComponent(cover)}`))
  assert.equal(upstream.mock.callCount(), 1)
  const next = await worker.fetch(request('/canteens/wala/'), bindings)
  assert.ok((await next.text()).includes(`path=${encodeURIComponent(gallery)}`))
  assert.equal(upstream.mock.callCount(), 3)
})

test('missing data gets a safe fallback and browser navigations keep their normal shell', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json([]))
  const bindings = { ...env, ASSETS: shareAsset() }
  const link = '/canteens/hidden'
  const browser = await worker.fetch(request(link, { headers: { 'Sec-Fetch-Mode': 'navigate' } }), bindings)
  assert.equal(browser.headers.get('etag'), '"html-hash"')
  assert.match(browser.headers.get('vary'), /Sec-Fetch-Mode/)
  assert.equal(upstream.mock.callCount(), 0)
  const crawler = await worker.fetch(request(link), bindings)
  const html = await crawler.text()
  assert.match(html, /<meta property="og:image" content="https:\/\/moraplates.live\/icons\/icon-512.png">/)
  assert.match(html, /<meta property="og:title" content="MoraPlates">/)
  assert.doesNotMatch(html, /functions\/v1\/photo/)
  assert.equal(upstream.mock.callCount(), 1)
})

test('share previews reject upstream redirects without following them', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async (_, options) => {
    assert.equal(options.redirect, 'manual')
    return new Response(null, { status: 307, headers: { Location: 'https://redirect.invalid/' } })
  })
  const response = await worker.fetch(request('/canteens/wala'), { ...env, ASSETS: shareAsset() })
  assert.match(await response.text(), /og:image" content="https:\/\/moraplates.live\/icons\/icon-512.png"/)
  assert.equal(upstream.mock.callCount(), 1)
})
