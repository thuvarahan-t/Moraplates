import { readPhotoPath } from '../supabase/functions/photo/serve.mjs'
import { createPhotoRedirectFetchHandler } from './photo-redirect.js'

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
// Matches the Supabase photos bucket's upload limit.
const MAX_PHOTO_BYTES = 5 * 1024 * 1024
const TIMEOUT_MS = 8_000
const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
}

const clean = value => (value ?? '').trim().replace(/^["']|["']$/g, '').trim()
const imageType = value => value?.split(';')[0].trim().toLowerCase()
const identityEncoding = value => !value || value.toLowerCase() === 'identity'
const allowedSize = size => Number.isSafeInteger(size) && size > 0 && size <= MAX_PHOTO_BYTES
const empty = (status, extra) => new Response(null, { status, headers: { ...PRIVATE_HEADERS, ...extra } })

function imageHeaders(type, etag, size, store = 'r2') {
  return {
    ...PRIVATE_HEADERS,
    'Cache-Control': 'private, no-cache, must-revalidate',
    'Content-Type': type,
    'Server-Timing': `photo-store;desc="${store}"`,
    ETag: etag,
    ...(size === undefined ? {} : { 'Content-Length': String(size) }),
  }
}

function matchesValidator(request, etag) {
  const value = request.headers.get('If-None-Match')
  return value?.trim() === '*' || value?.split(',').some(tag => tag.trim().replace(/^W\//, '') === etag)
}

function hasImageSignature(bytes, type) {
  switch (type) {
    case 'image/jpeg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    case 'image/png':
      return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, i) => bytes[i] === byte)
    case 'image/webp':
      return String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
        && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
    default:
      return false
  }
}

async function readOriginImage(stream, type, expectedSize) {
  if (!stream) return null
  const reader = stream.getReader()
  const chunks = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_PHOTO_BYTES || (expectedSize !== undefined && size > expectedSize)) {
        await reader.cancel()
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (!allowedSize(size) || (expectedSize !== undefined && size !== expectedSize)) return null

  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return hasImageSignature(bytes, type) ? bytes : null
}

export function createPhotoDeliveryFetchHandler(env, { fetchImpl = fetch } = {}) {
  const bucket = env.PHOTO_OBJECTS
  if (!bucket) return createPhotoRedirectFetchHandler(env)

  const project = clean(env.VITE_SUPABASE_URL).replace(/\/+$/, '')
  const anonKey = clean(env.VITE_SUPABASE_ANON_KEY)
  const fetchOptions = { redirect: 'manual', cache: 'no-store' }

  async function readSourceVersion(path) {
    const response = await fetchImpl(`${project}/rest/v1/rpc/photo_source_version`, {
      ...fetchOptions,
      method: 'POST',
      headers: { apikey: anonKey, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: JSON.stringify({ photo_path: path }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error('Photo visibility service unavailable')
    }
    const version = await response.json()
    if (version === null || (typeof version === 'string' && /^[0-9a-f]{32}$/.test(version))) return version
    throw new Error('Invalid photo version')
  }

  async function mirrorPhoto(path, version, bytes, type) {
    try {
      // A replacement at the same path can race the origin download.
      if (await readSourceVersion(path) !== version) return
      await bucket.put(`${version}/${path}`, bytes, { httpMetadata: { contentType: type } })
    } catch {
      // The origin response has already succeeded. A later request can fill R2.
    }
  }

  return async (request, ctx) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return empty(405, { Allow: 'GET, HEAD' })
    const path = readPhotoPath(request.url)
    if (!path) return empty(400)
    if (!project || !anonKey) return empty(503)

    try {
      // Every request, including a conditional read, must see a current visible
      // reference and the matching generation of the private object in Storage.
      const sourceVersion = await readSourceVersion(path)
      if (sourceVersion === null) return empty(404)

      const etag = `"${sourceVersion}"`
      const notModified = matchesValidator(request, etag)
      const metadataOnly = notModified || request.method === 'HEAD'
      const key = `${sourceVersion}/${path}`
      let object
      try {
        object = await (metadataOnly ? bucket.head(key) : bucket.get(key))
      } catch {
        // Supabase remains the source of truth while the mirror is unavailable.
      }
      const storedType = imageType(object?.httpMetadata?.contentType)
      if (IMAGE_TYPES.has(storedType)
        && identityEncoding(object.httpMetadata.contentEncoding) && allowedSize(object.size)
        && (metadataOnly || object.body)) {
        if (notModified) return new Response(null, { status: 304, headers: imageHeaders(storedType, etag) })
        return new Response(metadataOnly ? null : object.body, {
          headers: imageHeaders(storedType, etag, object.size),
        })
      }
      await object?.body?.cancel()

      // The legacy function independently checks permission. Only send the
      // validated path and an anonymous request, even on workers.dev previews.
      const url = `${project}/functions/v1/photo?path=${encodeURIComponent(path)}`
      const origin = await fetchImpl(url, {
        ...fetchOptions,
        method: metadataOnly ? 'HEAD' : 'GET',
        headers: { 'Accept-Encoding': 'identity', 'Cache-Control': 'no-store' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const type = imageType(origin.headers.get('Content-Type'))
      const length = origin.headers.get('Content-Length')
      const size = length === null ? undefined : Number(length)
      if (origin.status !== 200 || !IMAGE_TYPES.has(type) || origin.headers.has('Content-Range')
        || !identityEncoding(origin.headers.get('Content-Encoding')) || (size !== undefined && !allowedSize(size))) {
        await origin.body?.cancel()
        return empty(origin.status === 404 ? 404 : 502)
      }
      if (metadataOnly) {
        await origin.body?.cancel()
        return notModified ? new Response(null, { status: 304, headers: imageHeaders(type, etag, undefined, 'supabase') })
          : new Response(null, { headers: imageHeaders(type, etag, size, 'supabase') })
      }

      const bytes = await readOriginImage(origin.body, type, size)
      if (!bytes) return empty(502)
      if (ctx) ctx.waitUntil(mirrorPhoto(path, sourceVersion, bytes, type))
      return new Response(bytes, { headers: imageHeaders(type, etag, bytes.byteLength, 'supabase') })
    } catch {
      return empty(502)
    }
  }
}
