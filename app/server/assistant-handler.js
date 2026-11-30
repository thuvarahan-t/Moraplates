import { formatAssistantCatalog, loadAssistantCatalog } from './assistant-catalog.js'
import { askAssistantModel, greetAssistant } from './assistant-model.js'
import { stripContactDetails } from './assistant-context.js'

const MAX_QUESTION_LENGTH = 400
const MAX_HISTORY_ANSWER_LENGTH = 1200
const MAX_HISTORY_EXCHANGES = 8
const MAX_BODY_BYTES = 48 * 1024
const WINDOW_MS = 60_000
const REQUESTS_PER_WINDOW = 6

function reply(status, body, extraHeaders) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders }
  if (status === 429) headers['Retry-After'] = '60'
  return { status, headers, body: JSON.stringify(body) }
}

async function readChatRequest(getHeader, body, readChunks) {
  if (Number(getHeader('content-length')) > MAX_BODY_BYTES) return null
  if (getHeader('content-type')?.split(';')[0].trim() !== 'application/json') return null
  if (body === undefined) {
    const decoder = new TextDecoder()
    let text = ''
    let size = 0
    for await (const chunk of readChunks()) {
      size += chunk.byteLength
      if (size > MAX_BODY_BYTES) return null
      text += decoder.decode(chunk, { stream: true })
    }
    body = text + decoder.decode()
  }
  if (body instanceof Uint8Array) body = new TextDecoder().decode(body)
  if (typeof body === 'string') body = JSON.parse(body)
  return body
}

async function readStudent(url, anonKey, authorization, fetchImpl) {
  if (!/^Bearer [\w.-]{1,4096}$/i.test(authorization ?? '')) return null
  const headers = { apikey: anonKey, Authorization: authorization }
  const result = await fetchImpl(`${url}/auth/v1/user`, {
    headers,
    signal: AbortSignal.timeout(3500),
  })
  if ([400, 401, 403].includes(result.status)) return null
  if (!result.ok) throw new Error('Student session lookup failed')
  const user = await result.json()
  if (typeof user.id !== 'string' || !/^[^@\s]+@uom\.lk$/i.test(user.email ?? '')) return null

  const access = await fetchImpl(`${url}/rest/v1/rpc/account_access_status`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(3500),
  })
  if ([401, 403].includes(access.status)) return null
  if (!access.ok) throw new Error('Student account access check failed')
  const status = await access.json()
  return status === 'active' ? user.id : null
}

function cleanHistory(history) {
  if (!Array.isArray(history)) return []
  return history.slice(-MAX_HISTORY_EXCHANGES).flatMap(turn => {
    const question = typeof turn?.question === 'string' ? turn.question.trim() : ''
    const answer = typeof turn?.answer === 'string' ? turn.answer.trim() : ''
    if (!question || question.length > MAX_QUESTION_LENGTH || !answer || answer.length > MAX_HISTORY_ANSWER_LENGTH) return []
    return [{ question: stripContactDetails(question), answer: stripContactDetails(answer) }]
  })
}

function createAssistant(env, { fetchImpl = fetch, loadCatalog } = {}) {
  const apiKey = env.GEMINI_API_KEY?.trim()
  const url = env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '')
  const anonKey = env.VITE_SUPABASE_ANON_KEY?.trim()
  const limits = new Map()

  // Limit repeat requests within each running server. Gemini enforces the project quota.
  function reserveRequest(userId) {
    const now = Date.now()
    for (const [id, entry] of limits) if (entry.until <= now) limits.delete(id)
    const entry = limits.get(userId) ?? { count: 0, until: now + WINDOW_MS }
    if (entry.count >= REQUESTS_PER_WINDOW) return false
    entry.count += 1
    limits.set(userId, entry)
    return true
  }

  return async ({ method, getHeader, body, readChunks, catalogContext }) => {
    if (method !== 'POST') {
      return reply(405, { error: 'Use POST for questions.', code: 'invalid_question' }, { Allow: 'POST' })
    }
    if (!apiKey || !url || !anonKey) {
      return reply(503, { error: 'Helena is waiting for setup.', code: 'not_configured' })
    }
    const chat = await readChatRequest(getHeader, body, readChunks).catch(() => null)
    const question = typeof chat?.question === 'string' ? chat.question.trim() : ''
    if (!question || question.length > MAX_QUESTION_LENGTH) {
      return reply(400, { error: 'Enter a question up to 400 characters.', code: 'invalid_question' })
    }

    try {
      const userId = await readStudent(url, anonKey, getHeader('authorization'), fetchImpl)
      if (!userId) {
        return reply(401, { error: 'Sign in with your university email to ask.', code: 'unauthorized' })
      }
      const greeting = greetAssistant(question, chat.context)
      if (greeting) return reply(200, greeting)
      if (!reserveRequest(userId)) {
        return reply(429, { error: 'The kitchen is busy. Try again in a minute.', code: 'rate_limited' })
      }
      const snapshot = await loadCatalog?.(catalogContext)
      const catalog = snapshot ? formatAssistantCatalog(snapshot) : await loadAssistantCatalog({ url, anonKey, fetchImpl })
      const answer = await askAssistantModel({
        apiKey, question: stripContactDetails(question), history: cleanHistory(chat.history), context: chat.context, catalog, fetchImpl,
      })
      return reply(200, answer)
    } catch (error) {
      if (error?.status === 429) {
        return reply(429, { error: 'The kitchen is busy. Try again in a minute.', code: 'rate_limited' })
      }
      return reply(503, { error: 'Helena is temporarily unavailable.', code: 'unavailable' })
    }
  }
}

export function createAssistantHandler(env, options) {
  const ask = createAssistant(env, options)
  return async (request, response) => {
    const { status, headers, body } = await ask({
      method: request.method,
      getHeader: name => request.headers[name],
      body: request.body,
      readChunks: () => request.iterator({ destroyOnReturn: false }),
    })
    response.statusCode = status
    for (const [name, value] of Object.entries(headers)) response.setHeader(name, value)
    response.end(body)
  }
}

export function createAssistantFetchHandler(env, options) {
  const ask = createAssistant(env, options)
  return async (request, catalogContext) => {
    const { status, headers, body } = await ask({
      method: request.method,
      getHeader: name => request.headers.get(name),
      readChunks: () => request.body?.values({ preventCancel: true }) ?? [],
      catalogContext,
    })
    return new Response(body, { status, headers })
  }
}
