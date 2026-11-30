import { createAssistantFetchHandler } from './assistant-handler.js'
import { createPhotoRedirectFetchHandler } from './photo-redirect.js'

const handlersByEnv = new WeakMap()

export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url)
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
      return Response.json({ error: 'Route not found.' }, { status: 404 })
    }
    return env.ASSETS.fetch(request)
  },
}
