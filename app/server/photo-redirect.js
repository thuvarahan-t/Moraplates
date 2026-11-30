import { readPhotoPath } from '../supabase/functions/photo/serve.mjs'

export function createPhotoRedirect(env) {
  const url = (env.VITE_SUPABASE_URL ?? '').trim().replace(/^["']|["']$/g, '').trim().replace(/\/+$/, '')
  const endpoint = url ? `${url}/functions/v1/photo` : null

  return (request, response) => {
    response.setHeader('Cache-Control', 'private, no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD')
      response.statusCode = 405
    } else {
      const path = readPhotoPath(request.url)
      if (!path) {
        response.statusCode = 400
      } else if (!endpoint) {
        response.statusCode = 503
      } else {
        response.statusCode = 307
        response.setHeader('Location', `${endpoint}?path=${encodeURIComponent(path)}`)
      }
    }
    response.end()
  }
}
