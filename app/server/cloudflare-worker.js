import { createAssistantFetchHandler } from './assistant-handler.js'
import { createPhotoRedirectFetchHandler } from './photo-redirect.js'

const handlersByEnv = new WeakMap()
const noStore = { 'Cache-Control': 'no-store' }

export default {
  fetch(request, env) {
    const url = new URL(request.url)
    const { pathname } = url
    if (pathname === '/api/ask' || pathname === '/api/photo') {
      let handlers = handlersByEnv.get(env)
      if (!handlers) {
        handlers = {
          '/api/ask': createAssistantFetchHandler(env),
          '/api/photo': createPhotoRedirectFetchHandler(env),
        }
        handlersByEnv.set(env, handlers)
      }
      return handlers[pathname](request)
    }
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return Response.json({ error: 'Route not found.' }, { status: 404, headers: noStore })
    }
    // Existing files bypass the Worker. Only unmatched app routes receive the SPA shell.
    if ((request.method !== 'GET' && request.method !== 'HEAD') || pathname.startsWith('/assets/')
      || pathname.startsWith('/icons/') || pathname === '/sw.js' || pathname === '/manifest.webmanifest'
      || pathname === '/favicon.svg') {
      return new Response(null, { status: 404, headers: noStore })
    }
    return env.ASSETS.fetch(new Request(new URL('/', url), request))
  },
}
