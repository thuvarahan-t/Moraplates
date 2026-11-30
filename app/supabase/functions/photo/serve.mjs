const PHOTO_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[a-z0-9_-][a-z0-9_.-]{0,159}\.(?:jpe?g|png|webp)$/i
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

const photoHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
}

export function readPhotoPath(url) {
  const paths = new URL(url, 'http://localhost').searchParams.getAll('path')
  if (paths.length !== 1 || paths[0] !== paths[0].trim() || !PHOTO_PATH.test(paths[0])) return null
  return paths[0]
}

export function createPhotoHandler({ url, anonKey }, { fetchImpl = fetch } = {}) {
  const base = url?.replace(/\/+$/, '')
  const headers = { apikey: anonKey, Authorization: `Bearer ${anonKey}` }
  const empty = (status, headers = photoHeaders) => new Response(null, { status, headers })

  return async request => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return empty(405, { ...photoHeaders, Allow: 'GET, HEAD' })
    }
    const path = readPhotoPath(request.url)
    if (!path) return empty(400)
    if (!base || !anonKey) return empty(503)

    const signal = AbortSignal.timeout(8_000)
    try {
      // Check the database first, even if Storage has a cached copy of the file.
      const visibility = await fetchImpl(`${base}/rest/v1/rpc/can_serve_photo`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ photo_path: path }),
        signal,
      })
      if (!visibility.ok) {
        await visibility.body?.cancel()
        return empty(502)
      }
      if (await visibility.json() !== true) return empty(404)

      const objectPath = path.split('/').map(encodeURIComponent).join('/')
      const validator = request.headers.get('If-None-Match')
      const storageHeaders = { ...headers, 'Cache-Control': 'no-cache' }
      if (validator) storageHeaders['If-None-Match'] = validator
      const photo = await fetchImpl(`${base}/storage/v1/object/authenticated/photos/${objectPath}`, {
        method: request.method,
        headers: storageHeaders,
        signal,
        redirect: 'error',
      })
      const etag = photo.headers.get('etag')
      const responseHeaders = { ...photoHeaders }
      if (etag) {
        responseHeaders.ETag = etag
        responseHeaders['Cache-Control'] = 'private, no-cache, must-revalidate'
      }
      if (photo.status === 304 && validator) return empty(304, responseHeaders)

      const type = photo.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
      if (!photo.ok || !IMAGE_TYPES.has(type)) {
        await photo.body?.cancel()
        return empty(photo.status >= 500 ? 502 : 404)
      }

      return new Response(photo.body, { headers: { ...responseHeaders, 'Content-Type': type } })
    } catch {
      return empty(502)
    }
  }
}
