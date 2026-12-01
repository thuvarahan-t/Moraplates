import assert from 'node:assert/strict'
import test from 'node:test'
import { createPhotoDeliveryFetchHandler } from '../../server/photo-delivery.js'

const project = 'https://test.supabase.example'
const photoPath = '11111111-1111-4111-8111-111111111111/image.jpg'
const path = `/api/photo?path=${encodeURIComponent(photoPath)}`
const version = '1'.repeat(32)
const replacement = '2'.repeat(32)
const etag = `"${version}"`
const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9)

function fixture() {
  const calls = []
  const pending = []
  const objects = new Map()
  const ctx = { waitUntil: promise => pending.push(promise) }
  const state = {
    version,
    origin: options => new Response(options.method === 'HEAD' ? null : jpeg, {
      headers: { 'Content-Type': 'image/jpeg', 'Content-Length': jpeg.length },
    }),
  }
  const bucket = {
    async head(key) {
      calls.push(['head', key])
      const object = objects.get(key)
      return object && { size: object.bytes.byteLength, httpMetadata: object.httpMetadata }
    },
    async get(key) {
      calls.push(['get', key])
      const object = objects.get(key)
      return object && {
        size: object.bytes.byteLength, httpMetadata: object.httpMetadata, body: new Response(object.bytes).body,
      }
    },
    async put(key, bytes, { httpMetadata }) {
      calls.push(['put', key])
      objects.set(key, { bytes, httpMetadata })
    },
  }
  const deliver = createPhotoDeliveryFetchHandler({
    VITE_SUPABASE_URL: `${project}/`, VITE_SUPABASE_ANON_KEY: 'test-anon-key', PHOTO_OBJECTS: bucket,
  }, { fetchImpl: async (url, options) => {
    assert.equal(options.redirect, 'manual')
    assert.equal(options.cache, 'no-store')
    if (url.endsWith('/rest/v1/rpc/photo_source_version')) {
      assert.equal(options.method, 'POST')
      assert.equal(options.headers.apikey, 'test-anon-key')
      assert.equal(options.headers.Authorization, undefined)
      assert.deepEqual(JSON.parse(options.body), { photo_path: photoPath })
      calls.push(['visibility', photoPath])
      return state.version instanceof Response ? state.version : Response.json(state.version)
    }
    assert.equal(url, `${project}/functions/v1/photo?path=${encodeURIComponent(photoPath)}`)
    assert.equal(options.headers.Range, undefined)
    assert.equal(options.headers.Authorization, undefined)
    calls.push(['origin', options.method])
    return state.origin(options)
  } })
  const request = (options, target = path) => deliver(new Request(`https://example.workers.dev${target}`, options), ctx)
  const seed = (sourceVersion = version) => objects.set(`${sourceVersion}/${photoPath}`, {
    bytes: jpeg, httpMetadata: { contentType: 'image/jpeg' },
  })
  return { calls, pending, objects, state, bucket, request, seed }
}

test('R2 GET, HEAD and weak conditional reads all require current visibility', async () => {
  const { calls, state, request, seed } = fixture()
  seed()
  const response = await request({ headers: { Authorization: 'Bearer untrusted', Range: 'bytes=0-2' } })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('ETag'), etag)
  assert.equal(response.headers.get('Content-Type'), 'image/jpeg')
  assert.equal(response.headers.get('Cache-Control'), 'private, no-cache, must-revalidate')
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff')
  assert.equal(response.headers.get('Server-Timing'), 'photo-store;desc="r2"')
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), jpeg)

  const head = await request({ method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('Content-Length'), String(jpeg.length))
  assert.equal(await head.text(), '')

  const conditional = { headers: { 'If-None-Match': `"unrelated", W/${etag}` } }
  const unchanged = await request(conditional)
  assert.equal(unchanged.status, 304)
  assert.equal(unchanged.headers.get('ETag'), etag)
  assert.equal(await unchanged.text(), '')

  state.version = null
  const removed = await request(conditional)
  assert.equal(removed.status, 404)
  assert.equal(removed.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(removed.headers.get('ETag'), null)
  assert.deepEqual(calls, [
    ['visibility', photoPath], ['get', `${version}/${photoPath}`],
    ['visibility', photoPath], ['head', `${version}/${photoPath}`],
    ['visibility', photoPath], ['head', `${version}/${photoPath}`],
    ['visibility', photoPath],
  ])
})

test('photo delivery rejects invalid requests before making upstream calls, and fails closed on an invalid gate', async () => {
  const { calls, state, request, seed } = fixture()
  seed()
  assert.equal((await request(undefined, '/api/photo?path=..%2Fmissing.jpg')).status, 400)
  assert.equal((await request(undefined, `${path}&path=${encodeURIComponent(photoPath)}`)).status, 400)
  assert.equal((await request({ method: 'POST' })).status, 405)
  assert.deepEqual(calls, [])
  for (const unavailable of [true, '../../untrusted', new Response(null, { status: 307 }), new Response(null, { status: 503 })]) {
    state.version = unavailable
    const response = await request()
    assert.equal(response.status, 502)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  }
  assert.deepEqual(calls, Array(4).fill(['visibility', photoPath]))
})

test('an R2 miss uses the private Supabase function and fills the current version only', async () => {
  const { calls, pending, objects, state, request, seed } = fixture()
  seed()
  state.version = replacement
  const head = await request({ method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
  assert.equal(pending.length, 0)

  const response = await request({ headers: { Authorization: 'Bearer untrusted', 'If-None-Match': etag } })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('ETag'), `"${replacement}"`)
  assert.equal(response.headers.get('Server-Timing'), 'photo-store;desc="supabase"')
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), jpeg)
  await Promise.all(pending)
  assert.deepEqual(calls, [
    ['visibility', photoPath], ['head', `${replacement}/${photoPath}`], ['origin', 'HEAD'],
    ['visibility', photoPath], ['get', `${replacement}/${photoPath}`], ['origin', 'GET'],
    ['visibility', photoPath], ['put', `${replacement}/${photoPath}`],
  ])
  assert.equal(objects.size, 2)
  const hit = await request()
  assert.equal(hit.status, 200)
  assert.deepEqual(new Uint8Array(await hit.arrayBuffer()), jpeg)
  assert.deepEqual(calls.slice(-2), [['visibility', photoPath], ['get', `${replacement}/${photoPath}`]])
})

test('conditional origin misses use HEAD and R2 unavailability still permits a gated origin read', async () => {
  const { calls, pending, bucket, request } = fixture()
  bucket.head = bucket.get = async () => { throw new Error('R2 unavailable') }
  const response = await request({ headers: { 'If-None-Match': etag } })
  assert.equal(response.status, 304)
  assert.deepEqual(calls, [['visibility', photoPath], ['origin', 'HEAD']])
  assert.equal(pending.length, 0)
  const fallback = await request()
  assert.equal(fallback.status, 200)
  assert.deepEqual(new Uint8Array(await fallback.arrayBuffer()), jpeg)
  await Promise.all(pending)
})

test('a race with source replacement or removal does not populate R2', async () => {
  const { pending, objects, state, request } = fixture()
  state.origin = () => {
    state.version = replacement
    return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } })
  }
  assert.equal((await request()).status, 200)
  await Promise.all(pending)
  assert.equal(objects.size, 0)
})

test('the Worker never redirects to an upstream location or mirrors invalid, oversized or partial bytes', async () => {
  const { pending, state, request } = fixture()
  const headers = { 'Content-Type': 'image/jpeg' }
  const oversized = () => new Response(new Uint8Array(5 * 1024 * 1024 + 1), { headers })
  for (const upstream of [
    () => new Response(null, { status: 307, headers: { Location: 'https://untrusted.example' } }),
    () => new Response(jpeg, { status: 206, headers }),
    () => new Response(jpeg, { headers: { ...headers, 'Content-Range': 'bytes 0-5/8' } }),
    () => new Response(jpeg, { headers: { ...headers, 'Content-Length': jpeg.length + 1 } }),
    () => new Response(jpeg, { headers: { 'Content-Type': 'text/html' } }),
    () => new Response('<script></script>', { headers }),
    oversized,
  ]) {
    state.origin = upstream
    const response = await request({ headers: { Range: 'bytes=0-2' } })
    assert.equal(response.status, 502)
    assert.equal(response.headers.get('Location'), null)
    assert.equal(await response.text(), '')
  }
  assert.equal(pending.length, 0)
})
