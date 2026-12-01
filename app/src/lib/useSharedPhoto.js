import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useAuth } from './auth'
import { useFx } from './fx'
import { supabase } from './supabase'
import { useSignInGate } from './useSignInGate'

const PHOTO_PARAM = 'shared-photo'
const PENDING_KEY = 'moraplates.pending-share-photo'
const SHARE_CACHE = 'moraplates-share-inbox'
const SHARE_TTL = 15 * 60_000
const TOKEN = /^\d{13}-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const expired = token => !TOKEN.test(token) || Date.now() - Number(token.slice(0, 13)) >= SHARE_TTL

function savedToken(token) {
  try {
    if (token === undefined) return sessionStorage.getItem(PENDING_KEY)
    if (token) sessionStorage.setItem(PENDING_KEY, token)
    else sessionStorage.removeItem(PENDING_KEY)
  } catch { /* An in-memory handoff still works across internal navigation. */ }
  return null
}

async function takePhoto(token) {
  if (!TOKEN.test(token)) return null
  const cache = await caches.open(SHARE_CACHE)
  const url = new URL(`/share-photo/${token}`, window.location.origin).href
  const response = await cache.match(url)
  if (!response || !await cache.delete(url)) return null
  if (expired(token)) return null
  const name = decodeURIComponent(response.headers.get('X-Photo-Name') || 'Shared photo')
  const blob = await response.blob()
  return new File([blob], name, { type: blob.type })
}

export function useSharedPhoto(openPhoto) {
  const { pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const { ready, session } = useAuth()
  const { toast } = useFx()
  const gate = useSignInGate()
  const [pending, setPending] = useState(savedToken)
  const prompted = useRef(null)
  const handoff = useRef(null)
  const incoming = new URLSearchParams(search).get(PHOTO_PARAM)

  useEffect(() => {
    if (!incoming) return
    const params = new URLSearchParams(search)
    params.delete(PHOTO_PARAM)
    const token = TOKEN.test(incoming) ? incoming : null
    savedToken(token)
    setPending(token)
    navigate({ pathname, search: params.toString(), hash }, { replace: true })
    if (incoming === 'error') toast('Share one photo smaller than 100 MB, then try again.')
    if (incoming === 'update') toast('Open and update the installed app, then share the photo again.')
  }, [hash, incoming, navigate, pathname, search, toast])

  useEffect(() => {
    if (!pending || incoming || !ready) return
    if (expired(pending)) {
      savedToken(null)
      setPending(null)
      void takePhoto(pending).catch(() => {})
      if (session) toast('That shared photo expired. Share it again.')
      return
    }
    if (!supabase) {
      savedToken(null)
      setPending(null)
      toast('Sign-in is unavailable here. Open the installed MoraPlates app to share a photo.')
      return
    }
    if (!session) {
      if (prompted.current !== pending) {
        prompted.current = pending
        if (pathname !== '/welcome') gate('to open your shared photo')
      }
      return
    }
    if (handoff.current?.token !== pending) {
      handoff.current = { token: pending, photo: takePhoto(pending).catch(() => null) }
    }
    let active = true
    handoff.current.photo.then(photo => {
      if (!active) return
      savedToken(null)
      setPending(null)
      if (photo) openPhoto(photo)
      else toast('That shared photo expired or could not be opened. Share it again.')
    })
    return () => { active = false }
  }, [gate, incoming, openPhoto, pathname, pending, ready, session, toast])
}
