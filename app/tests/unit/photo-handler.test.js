import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { createPhotoRedirect } from '../../server/photo-redirect.js'
import { createPhotoHandler } from '../../supabase/functions/photo/serve.mjs'

const photoPath = '01234567-89ab-cdef-0123-456789abcdef/image.jpg'
const env = { url: 'https://storage.invalid/', anonKey: 'test-anon-key' }
const endpoint = `${env.url}functions/v1/photo?path=`
const url = endpoint + encodeURIComponent(photoPath)

test('photo handler blocks a newly hidden asset without using the cached Storage copy', async () => {
  const requests = []
  let visible = true
  const handler = createPhotoHandler(env, { fetchImpl: async (url, options) => {
    requests.push([url, options])
    if (url.endsWith('/can_serve_photo')) return Response.json(visible)
    if (options.headers['If-None-Match'] === '"photo-etag"') {
      return new Response(null, { status: 304, headers: { ETag: '"photo-etag"' } })
    }
    return new Response(options.method === 'HEAD' ? null : new Uint8Array([0xff, 0xd8, 0xff]), {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000', ETag: '"photo-etag"' },
    })
  } })
  const allowed = await handler(new Request(url, { headers: { Authorization: 'Bearer untrusted-caller' } }))
  assert.equal(allowed.status, 200)
  assert.equal(allowed.headers.get('Cache-Control'), 'private, no-cache, must-revalidate')
  assert.equal(allowed.headers.get('Content-Type'), 'image/jpeg')
  assert.deepEqual([...new Uint8Array(await allowed.arrayBuffer())], [0xff, 0xd8, 0xff])
  assert.equal(requests[0][0], 'https://storage.invalid/rest/v1/rpc/can_serve_photo')
  assert.deepEqual(JSON.parse(requests[0][1].body), { photo_path: photoPath })
  assert.equal(requests[1][0], `https://storage.invalid/storage/v1/object/authenticated/photos/${photoPath}`)
  assert.equal(requests[1][1].headers.Authorization, 'Bearer test-anon-key')

  const head = await handler(new Request(url, { method: 'HEAD' }))
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('Content-Type'), 'image/jpeg')
  assert.equal(await head.text(), '')
  assert.equal(requests[3][1].method, 'HEAD')

  const conditional = { headers: { 'If-None-Match': allowed.headers.get('ETag') } }
  const unchanged = await handler(new Request(url, conditional))
  assert.equal(unchanged.status, 304)
  assert.equal(unchanged.headers.get('ETag'), '"photo-etag"')
  assert.equal(await unchanged.text(), '')

  visible = false
  const hidden = await handler(new Request(url, conditional))
  assert.equal(hidden.status, 404)
  assert.equal(hidden.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(await hidden.text(), '')
  assert.equal(requests.length, 7)
  assert.match(requests[6][0], /can_serve_photo$/)
})

test('photo handler rejects invalid paths and methods before touching Supabase', async () => {
  let requests = 0
  const handler = createPhotoHandler(env, { fetchImpl: async () => { requests += 1 } })
  for (const invalid of ['../image.jpg', `/${photoPath}`, `${photoPath}\n`, photoPath + '/image.png']) {
    assert.equal((await handler(new Request(endpoint + encodeURIComponent(invalid)))).status, 400)
  }
  assert.equal((await handler(new Request(url + '&path=another.jpg'))).status, 400)
  const method = await handler(new Request(url, { method: 'POST' }))
  assert.equal(method.status, 405)
  assert.equal(method.headers.get('Allow'), 'GET, HEAD')
  assert.equal(requests, 0)
})

test('legacy photo requests redirect without transferring image bytes', async () => {
  const server = createServer(createPhotoRedirect({ VITE_SUPABASE_URL: env.url }))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const legacyUrl = `http://127.0.0.1:${server.address().port}/api/photo?path=${encodeURIComponent(photoPath)}`
    const response = await fetch(legacyUrl, { redirect: 'manual' })
    assert.equal(response.status, 307)
    assert.equal(response.headers.get('Location'), url)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    assert.equal(await response.text(), '')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
