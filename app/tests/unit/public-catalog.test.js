import assert from 'node:assert/strict'
import test from 'node:test'
import { formatAssistantCatalog } from '../../server/assistant-catalog.js'
import { createPublicCatalogReader } from '../../server/public-catalog.js'
import worker from '../../server/cloudflare-worker.js'

const origin = 'https://moraplates.live'
const project = 'https://test.supabase.example'
const start = Date.parse('2026-11-30T03:00:00Z')
const env = { VITE_SUPABASE_URL: project, VITE_SUPABASE_ANON_KEY: 'publishable-test-key' }

function setup(time = start) {
  let now = time
  const week = new Date(time - 2.5 * 60 * 60 * 1000)
  week.setUTCDate(week.getUTCDate() - ((week.getUTCDay() + 6) % 7))
  let state = { visibilityRevision: '1', catalogRevision: '1', voteWeek: week.toISOString().slice(0, 10) }
  let failState = false
  let overrideSnapshot = snapshot => snapshot
  const calls = []
  const entries = new Map()
  const cache = {
    async match(key) { return entries.get(key.url)?.clone() },
    async put(key, response) { entries.set(key.url, response) },
  }
  const fetchImpl = async (input, options) => {
    assert.equal(options.headers.apikey, 'publishable-test-key')
    assert.equal(options.headers.Authorization, undefined)
    assert.equal(options.method, 'POST')
    const name = new URL(input).pathname.split('/').at(-1)
    calls.push(name)
    if (name === 'catalog_cache_state') {
      return failState ? new Response(null, { status: 503 }) : Response.json(state)
    }
    assert.equal(name, 'public_catalog_snapshot')
    return Response.json(overrideSnapshot({
      ...state,
      observedAt: new Date(now).toISOString(),
      canteens: [{ id: 'it', name: 'IT Canteen', opens_at: 0, closes_at: 24 }],
      foods: [{ id: 'rice', name: 'Rice', canteen_id: 'it', price: 100 }],
    }))
  }
  const reader = createPublicCatalogReader(env, { fetchImpl, now: () => now })
  return {
    read: () => reader({ origin, cache }), calls, entries, cache, fetchImpl,
    advance: milliseconds => { now += milliseconds },
    setState: patch => { state = { ...state, ...patch } },
    failState: () => { failState = true },
    override: transform => { overrideSnapshot = transform },
  }
}

test('a warm catalog checks the revision and skips loading the views until the original expiry', async () => {
  const fixture = setup()
  const first = await fixture.read()
  assert.equal(first.outcome, 'miss')
  assert.equal(first.ttlMs, 30_000)
  fixture.advance(20_000)
  const repeat = await fixture.read()
  assert.equal(repeat.outcome, 'hit')
  assert.equal(repeat.ttlMs, 10_000)
  assert.equal(repeat.snapshot.observedAt, first.snapshot.observedAt)
  assert.deepEqual(fixture.calls, ['catalog_cache_state', 'public_catalog_snapshot', 'catalog_cache_state'])
  fixture.advance(10_000)
  assert.equal((await fixture.read()).outcome, 'miss')
})

test('catalog edits and ban revisions bypass old entries and a failed gate cannot serve them', async () => {
  const fixture = setup()
  await fixture.read()
  fixture.setState({ catalogRevision: '2' })
  fixture.override(snapshot => ({ ...snapshot, foods: [{ ...snapshot.foods[0], price: 175 }] }))
  assert.equal((await fixture.read()).snapshot.foods[0].price, 175)
  fixture.setState({ visibilityRevision: '2' })
  fixture.override(snapshot => ({ ...snapshot, canteens: [], foods: [] }))
  assert.deepEqual((await fixture.read()).snapshot.canteens, [])
  fixture.failState()
  assert.deepEqual(await fixture.read(), { outcome: 'bypass', snapshot: null })
  assert.equal(fixture.calls.at(-1), 'catalog_cache_state')
})

test('a racing write stores the snapshot only under the revision seen by its SQL read', async () => {
  const fixture = setup()
  fixture.override(snapshot => ({ ...snapshot, catalogRevision: '2' }))
  assert.equal((await fixture.read()).snapshot.catalogRevision, '2')
  assert.equal(fixture.entries.size, 1)
  assert.equal(new URL([...fixture.entries.keys()][0]).searchParams.get('catalog'), '2')
  fixture.setState({ catalogRevision: '2' })
  assert.equal((await fixture.read()).outcome, 'hit')
})

test('weekly standings and status overrides expire at their actual Colombo boundaries', async () => {
  const week = setup(Date.parse('2026-12-07T02:29:55Z'))
  assert.equal((await week.read()).ttlMs, 5000)
  week.advance(5000)
  week.setState({ voteWeek: '2026-12-07' })
  assert.equal((await week.read()).outcome, 'miss')

  const status = setup()
  const end = start + 4200
  status.override(snapshot => ({
    ...snapshot, canteens: [{ ...snapshot.canteens[0], reported_closed_until: new Date(end).toISOString() }],
  }))
  const result = await status.read()
  assert.equal(result.ttlMs, 4200)
  assert.equal(formatAssistantCatalog(result.snapshot, start).canteens[0].openNow, false)
  assert.equal(formatAssistantCatalog(result.snapshot, end).canteens[0].openNow, true)
})

test('the guest catalog remains no-store and exposes neither a revision key nor private request headers', async t => {
  const fixture = setup(Date.now())
  t.mock.method(globalThis, 'fetch', fixture.fetchImpl)
  const bindings = { ...env, PUBLIC_CATALOG_CACHE: 'all' }
  const request = new Request(`${origin}/api/catalog?nonce=arbitrary`, { headers: { Authorization: 'Bearer viewer' } })
  const response = await worker.fetch(request, bindings)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.match(response.headers.get('server-timing'), /miss/)
  const body = await response.json()
  assert.deepEqual(Object.keys(body), ['canteens', 'foods', 'observedAt', 'ttlMs', 'projectUrl'])
  assert.equal(body.projectUrl, project)
  assert.equal(body.foods[0].price, 100)
  assert.equal((await worker.fetch(new Request(`${origin}/api/catalog`, { method: 'POST' }), bindings)).status, 405)
  fixture.failState()
  assert.equal((await worker.fetch(request, bindings)).status, 503)
})

test('Helena reuses the guest catalog after live auth and answers with a revised price on the next request', async t => {
  const fixture = setup(Date.now())
  let active = true
  let accessChecks = 0
  let authChecks = 0
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input)
    if (url.pathname === '/auth/v1/user') {
      assert.equal(options.headers.Authorization, 'Bearer student.token')
      authChecks++
      return Response.json({ id: 'student-id', email: 'student@uom.lk' })
    }
    if (url.pathname.endsWith('/rpc/account_access_status')) {
      accessChecks++
      return Response.json(active ? 'active' : 'banned')
    }
    if (url.pathname.endsWith('/interactions')) {
      return Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{
        type: 'text', text: JSON.stringify({ intent: 'price', language: 'en', foodIds: ['food-1'] }),
      }] }] })
    }
    return fixture.fetchImpl(input, options)
  })
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'caches')
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: { default: fixture.cache } })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'caches', previous)
    else delete globalThis.caches
  })
  const bindings = { ...env, GEMINI_API_KEY: 'test-gemini-key', PUBLIC_CATALOG_CACHE: 'all' }
  const guest = await worker.fetch(new Request(`${origin}/api/catalog`), bindings)
  assert.equal(guest.status, 200)
  const ask = () => worker.fetch(new Request(`${origin}/api/ask`, {
    method: 'POST', headers: { Authorization: 'Bearer student.token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'How much is the rice?' }),
  }), bindings)
  const first = await ask()
  assert.equal(first.status, 200)
  assert.match(first.headers.get('server-timing'), /hit/)
  assert.match((await first.json()).answer, /100/)

  fixture.setState({ catalogRevision: '2' })
  fixture.override(snapshot => ({ ...snapshot, foods: [{ ...snapshot.foods[0], price: 175 }] }))
  const revised = await ask()
  assert.match(revised.headers.get('server-timing'), /miss/)
  assert.match((await revised.json()).answer, /175/)
  active = false
  assert.equal((await ask()).status, 401)
  assert.equal(authChecks, 3)
  assert.equal(accessChecks, 3)
  assert.deepEqual(fixture.calls, ['catalog_cache_state', 'public_catalog_snapshot', 'catalog_cache_state',
    'catalog_cache_state', 'public_catalog_snapshot'])
})
