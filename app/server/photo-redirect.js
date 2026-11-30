import { readPhotoPath } from '../supabase/functions/photo/serve.mjs'

function createPhotoRedirectReply(env) {
  const url = (env.VITE_SUPABASE_URL ?? '').trim().replace(/^["']|["']$/g, '').trim().replace(/\/+$/, '')
  const endpoint = url ? `${url}/functions/v1/photo` : null

  return request => {
    const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } }
    }

    const path = readPhotoPath(request.url)
    if (!path) return { status: 400, headers }
    if (!endpoint) return { status: 503, headers }

    const location = `${endpoint}?path=${encodeURIComponent(path)}`
    return { status: 307, headers: { ...headers, Location: location } }
  }
}

export function createPhotoRedirect(env) {
  const redirect = createPhotoRedirectReply(env)
  return (request, response) => {
    const { status, headers } = redirect(request)
    response.statusCode = status
    for (const [name, value] of Object.entries(headers)) response.setHeader(name, value)
    response.end()
  }
}

export function createPhotoRedirectFetchHandler(env) {
  const redirect = createPhotoRedirectReply(env)
  return request => new Response(null, redirect(request))
}
