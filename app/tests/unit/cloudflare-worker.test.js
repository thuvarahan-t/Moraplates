import assert from 'node:assert/strict'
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
