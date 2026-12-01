import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
const origin = 'https://moraplates.example'
const manifestPath = '/manifest.webmanifest'
const html = text => new Response(text, { headers: { 'Content-Type': 'text/html' } })
const script = text => new Response(text, { headers: { 'Content-Type': 'text/javascript' } })
const manifest = name => new Response(JSON.stringify({ name }), { headers: { 'Content-Type': 'application/manifest+json' } })

function worker(id, fetch, buckets = new Map()) {
  const listeners = new Map()
  const entry = `/assets/index-${id}.js`
  const lazy = `/assets/lazy-${id}.js`
  const build = { id, boot: ['/', entry, manifestPath], assets: [entry, lazy] }
  runInNewContext(source.replace('/* @moraplates-build */ null', JSON.stringify(build)), {
    Response, URL, File, TransformStream, crypto, fetch,
    self: {
      location: { origin },
      addEventListener: (name, listener) => listeners.set(name, listener),
      clients: { claim: async () => {} },
    },
    caches: {
      open: async name => {
        if (!buckets.has(name)) buckets.set(name, new Map())
        const contents = buckets.get(name)
        return {
          match: async path => contents.get(path)?.clone(),
          put: async (path, response) => { contents.set(path, response) },
          keys: async () => [...contents.keys()].map(url => new Request(url, { headers: {} })),
          delete: async entry => contents.delete(entry.url),
        }
      },
      keys: async () => [...buckets.keys()],
      delete: async name => buckets.delete(name),
    },
  })
  async function dispatch(name, request) {
    let response
    const work = []
    listeners.get(name)({ request, waitUntil: promise => work.push(promise), respondWith: promise => { response = promise } })
    await Promise.all(work)
    return await response
  }
  return { dispatch, entry, lazy, buckets }
}

const request = (path, mode) => ({ url: new URL(path, origin).href, method: 'GET', mode, headers: new Headers() })

test('offline navigation retains the installed HTML and its boot files across a release', async () => {
  let online = true
  const build = worker('first', async input => {
    if (!online) throw new Error('offline')
    if (input === '/') return html('<meta content="first">')
    if (input === build.entry) return script('boot')
    if (input === manifestPath) return manifest('first')
    return html('<meta content="second">')
  })
  await build.dispatch('install')
  assert.match(await (await build.dispatch('fetch', request('/canteens', 'navigate'))).text(), /second/)

  online = false
  assert.match(await (await build.dispatch('fetch', request('/canteens', 'navigate'))).text(), /first/)
  assert.equal(await (await build.dispatch('fetch', request(build.entry))).text(), 'boot')

  const second = worker('second', async input => {
    if (input === '/') return html('<meta content="second">')
    if (input === manifestPath) return manifest('second')
    return script('new boot')
  }, build.buckets)
  await second.dispatch('install')
  assert.equal(build.buckets.size, 2)
  await second.dispatch('activate')
  assert.deepEqual([...build.buckets.keys()], ['moraplates-shell-second'])
})

test('the manifest revalidates online and uses the installed copy offline', async () => {
  let name = 'first'
  const build = worker('first', async input => {
    if (input === '/') return html('<meta content="first">')
    if (input === build.entry) return script('boot')
    if (!name) throw new Error('offline')
    return manifest(name)
  })
  await build.dispatch('install')
  name = 'second'
  assert.deepEqual(await (await build.dispatch('fetch', request(manifestPath))).json(), { name: 'second' })
  name = null
  assert.deepEqual(await (await build.dispatch('fetch', request(manifestPath))).json(), { name: 'first' })
})

test('the worker leaves API, remote requests, and unknown chunks to the network', async () => {
  const build = worker('first', async () => { throw new Error('Unexpected fetch') })
  for (const path of ['/api', '/api/photo?path=123', '/api/catalog', '/assets/missing.js', 'https://fonts.gstatic.com/example']) {
    assert.equal(await build.dispatch('fetch', request(path, 'navigate')), undefined)
  }
  assert.equal(build.buckets.size, 0)
})

test('a gallery share stores a photo locally and survives a shell update', async () => {
  const { share_target: target } = JSON.parse(readFileSync(new URL('../../public/manifest.webmanifest', import.meta.url)))
  assert.deepEqual([target.method, target.enctype], ['POST', 'multipart/form-data'])
  const photo = new File([Uint8Array.of(137, 80, 78, 71)], 'my plate.png', { type: 'image/png' })
  const body = new FormData()
  body.append(target.params.files[0].name, photo)
  const post = new Request(new URL(target.action, origin), { method: 'POST', body })
  const formNavigation = { url: post.url, method: post.method, headers: post.headers, body: post.body, mode: 'navigate' }
  const first = worker('first', async () => assert.fail('Shared photos must not be fetched from the network'))
  const response = await first.dispatch('fetch', formNavigation)
  assert.equal(response.status, 303)
  const destination = new URL(response.headers.get('location'))
  assert.equal(destination.origin, origin)
  assert.equal(destination.pathname, '/')
  const token = destination.searchParams.get('shared-photo')
  assert.match(token, /^\d{13}-[0-9a-f-]{36}$/)
  const next = worker('next', async () => assert.fail('Unexpected fetch'), first.buckets)
  await next.dispatch('activate')
  const cached = next.buckets.get('moraplates-share-inbox').get(`${origin}/share-photo/${token}`)
  assert.equal(cached.headers.get('content-type'), 'image/png')
  assert.equal(decodeURIComponent(cached.headers.get('x-photo-name')), photo.name)
  assert.deepEqual(await cached.arrayBuffer(), await photo.arrayBuffer())
})

test('the gallery share rejects a non-photo without writing a file', async () => {
  const build = worker('first', async () => assert.fail('Unexpected fetch'))
  const body = new FormData()
  body.append('photo', new File(['text'], 'notes.txt', { type: 'text/plain' }))
  const post = new Request(`${origin}/share-photo`, { method: 'POST', body })
  const response = await build.dispatch('fetch', { url: post.url, method: post.method, headers: post.headers, body: post.body, mode: 'navigate' })
  assert.equal(response.status, 303)
  assert.equal(new URL(response.headers.get('location')).searchParams.get('shared-photo'), 'error')
  assert.equal(build.buckets.size, 0)
})

test('a cross-site form cannot place a photo in the local inbox', async () => {
  const build = worker('first', async () => assert.fail('Unexpected fetch'))
  const body = new FormData()
  body.append('photo', new File([Uint8Array.of(137, 80, 78, 71)], 'plate.png', { type: 'image/png' }))
  const post = new Request(`${origin}/share-photo`, {
    method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site' }, body,
  })
  const response = await build.dispatch('fetch', { url: post.url, method: post.method, headers: post.headers, body: post.body, mode: 'navigate' })
  assert.equal(new URL(response.headers.get('location')).searchParams.get('shared-photo'), 'error')
  assert.equal(build.buckets.size, 0)
})

test('the worker skips HTML fallbacks for chunks and rejects an incompatible shell during installation', async () => {
  let serveScript = false
  const build = worker('first', async () => serveScript ? script('valid') : html('Wrong release'))
  await assert.rejects(build.dispatch('install'), /installation|Invalid precache/)
  assert.equal(build.buckets.size, 0)

  const lazy = request(build.lazy)
  assert.equal(await (await build.dispatch('fetch', lazy)).text(), 'Wrong release')
  assert.equal(build.buckets.get('moraplates-shell-first').size, 0)
  serveScript = true
  assert.equal(await (await build.dispatch('fetch', lazy)).text(), 'valid')
  assert.ok(build.buckets.get('moraplates-shell-first').has(build.lazy))
})
