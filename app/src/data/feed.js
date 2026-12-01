import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useFx } from '../lib/fx'
import { usePost } from '../lib/post'
import { prepareActionFeedback } from '../lib/feedback'
import { fetchPosts, setLike, markPostSeen } from './queries'
import { POST_READS } from './readKeys'
import { queryKey } from './queryCache'
import { readSeen, rememberSeen } from '../lib/seen'
import { SAMPLE_FOODS, SAMPLE_POSTS } from './sample'

// Post shape used by the UI: see fetchPosts() in queries.js.

export function samplePosts() {
  const now = Date.now()
  return SAMPLE_POSTS.map(([id, name, faculty, canteenId, foodId, rating, caption, likes, mins]) => {
    const f = SAMPLE_FOODS.find(x => x.id === foodId)
    return { id: String(id), userId: 'demo-' + name.toLowerCase().replace(/[^a-z]/g, ''), canteenId, foodId, rating, caption, createdIso: new Date(now - mins * 60_000).toISOString(), createdAt: now - mins * 60_000, author: { name, faculty }, food: { name: f.name, price: f.price }, likes, comments: 0, liked: false }
  })
}

/** Optimistic like toggle over a list of posts held in `setPosts` state. */
export function useLikeToggle(postsRef, setPosts) {
  const { toast } = useFx()
  const { session } = useAuth()
  const { cache, pendingLikes } = usePost()
  const userId = session?.user?.id

  return useCallback((id, targetLiked) => {
    if (pendingLikes.has(id)) return false
    const p = postsRef.current?.find(x => x.id === id)
    if (!p) return false
    const liked = targetLiked ?? !p.liked
    if (liked === p.liked) return false
    if (supabase && !userId) { toast('Sign in with your @uom.lk email to like plates'); return false }

    const confirmFeedback = liked ? prepareActionFeedback('like') : undefined
    const apply = l => setPosts(ps => ps?.map(x => (x.id === id ? { ...x, liked: l, likes: Math.max(0, x.likes + (x.liked === l ? 0 : l ? 1 : -1)) } : x)) ?? ps)
    apply(liked)
    if (supabase) {
      const write = setLike(id, userId, liked).then(() => {
        cache.evict(...POST_READS)
        confirmFeedback?.()
      }).catch(err => {
        console.error(err)
        apply(!liked)
        toast("Couldn't save your like. Try again.")
      }).finally(() => pendingLikes.delete(id))
      pendingLikes.set(id, write)
    } else confirmFeedback?.()
    return liked
  }, [cache, pendingLikes, postsRef, setPosts, userId, toast])
}

const PAGE_SIZE = 20
const feedKey = (canteenId, past, before) => queryKey('feed', canteenId, past, before?.createdIso, before?.id)
const hasNextPage = page => !!page && (!page.past || !!page.cursor)

function feedPage(rows, past, seen, displayed) {
  const posts = rows.filter(p => !displayed?.has(p.id) && (past || !seen.has(String(p.id))))
  return { posts, cursor: rows.length === PAGE_SIZE ? rows.at(-1) : null, past }
}

function readCachedFeed(cache, canteenId, seen) {
  if (!supabase) return null
  let cursor = null
  do {
    const rows = cache.fresh(feedKey(canteenId, false, cursor))
    if (!rows) return null
    const page = feedPage(rows, false, seen)
    if (page.posts.length) return page
    cursor = page.cursor
  } while (cursor)
  const rows = cache.fresh(feedKey(canteenId, true))
  return rows ? feedPage(rows, true, seen) : null
}

async function fetchFeedPage(cache, userId, canteenId, { past, before, seen, displayed, isCurrent }) {
  if (!supabase) {
    const rows = samplePosts().filter(p => !canteenId || p.canteenId === canteenId)
    return feedPage(rows, past, seen, displayed)
  }

  let cursor = before
  do {
    const pageStart = cursor
    const rows = await cache.load(feedKey(canteenId, past, pageStart), () => fetchPosts(userId, { canteenId, unseen: !past, withFollowing: true, before: pageStart, limit: PAGE_SIZE }))
    const page = feedPage(rows, past, seen, displayed)
    if (page.posts.length || !page.cursor) return page
    cursor = page.cursor
  } while (isCurrent())
}

async function fetchFollowingPage(cache, userId, canteenId, page, options) {
  if (!page.past && page.cursor) {
    const fresh = await fetchFeedPage(cache, userId, canteenId, { ...options, past: false, before: page.cursor })
    if (!options.isCurrent() || fresh.posts.length) return fresh
  }
  return fetchFeedPage(cache, userId, canteenId, { ...options, past: true, before: page.past ? page.cursor : null })
}

/** Keep current cards in place while reading, and bring back history once the fresh queue is exhausted. */
export function useFeed(canteenId) {
  const { session, ready } = useAuth()
  const { cache, feedVersion, refreshFeed } = usePost()
  const userId = session?.user?.id
  const start = useMemo(() => {
    const seen = readSeen(userId)
    return { seen, page: ready ? readCachedFeed(cache, canteenId, seen) : null }
  }, [cache, canteenId, userId, ready, feedVersion])
  const [displayScope, setDisplayScope] = useState(start)
  const [posts, setPosts] = useState(start.page?.posts ?? null)
  const [error, setError] = useState(null)
  const [page, setPage] = useState(start.page)
  const [loadingMore, setLoadingMore] = useState(false)
  const [pageError, setPageError] = useState(false)
  const [seenCount, setSeenCount] = useState(0)
  const active = useRef(null)
  const current = useRef(posts)
  const visiblePosts = displayScope === start ? posts : start.page?.posts ?? null
  current.current = visiblePosts
  useEffect(() => {
    if (!ready) return
    const run = { scope: start, seen: new Set(start.seen), requestedPage: null }
    active.current = run
    const isCurrent = () => active.current === run
    const options = { seen: run.seen, isCurrent }
    setDisplayScope(start)
    setPosts(start.page?.posts ?? null)
    setError(null)
    setPage(start.page)
    setLoadingMore(false)
    setPageError(false)
    setSeenCount(0)

    async function load() {
      try {
        let first = await fetchFeedPage(cache, userId, canteenId, { ...options, past: false })
        if (!isCurrent()) return
        if (!first.posts.length) first = await fetchFeedPage(cache, userId, canteenId, { ...options, past: true })
        if (!isCurrent()) return
        setPosts(first.posts)
        setPage({ cursor: first.cursor, past: first.past })
      } catch (e) {
        if (!isCurrent()) return
        console.error('Feed query failed', e.code, e.message)
        setError(e)
        setPosts([])
      }
    }
    if (!start.page) load()
    return () => { active.current = null }
  }, [cache, userId, canteenId, ready, start])

  const markSeen = useCallback(id => {
    const run = active.current
    if (run?.scope !== start || run.seen.has(String(id))) return
    run.seen.add(String(id))
    setSeenCount(count => count + 1)
    rememberSeen(userId, id)
    if (supabase && userId) markPostSeen(id).catch(e => console.warn('Seen history sync failed', e.message))
  }, [start, userId])

  const fetchNext = useCallback((run, after, displayed) => fetchFollowingPage(cache, userId, canteenId, after, {
    isCurrent: () => active.current === run,
    seen: run.seen,
    displayed,
  }), [cache, userId, canteenId])

  useEffect(() => {
    const run = active.current
    if (run?.scope !== start || displayScope !== start || !hasNextPage(page) || pageError || run.requestedPage === page) return
    // Warm the same cache the near-bottom loader uses, without changing the visible list.
    fetchNext(run, page, new Set(current.current.map(p => p.id))).catch(() => {})
  }, [displayScope, start, page, pageError, fetchNext])

  const loadMore = useCallback(async () => {
    const run = active.current
    if (run?.scope !== start || displayScope !== start || !hasNextPage(page) || run.requestedPage === page) return
    const isCurrent = () => active.current === run
    const displayed = new Set(current.current.map(p => p.id))
    run.requestedPage = page
    setLoadingMore(true)
    setPageError(false)
    try {
      const next = await fetchNext(run, page, displayed)
      if (!isCurrent()) return
      setPosts(old => [...old, ...next.posts])
      const freshCount = page.past ? page.freshCount : displayed.size
      setPage({ cursor: next.cursor, past: next.past, freshCount })
    } catch {
      if (isCurrent()) {
        run.requestedPage = null
        setPageError(true)
      }
    } finally {
      if (isCurrent()) setLoadingMore(false)
    }
  }, [displayScope, page, start, fetchNext])

  useEffect(() => {
    if (page && !page.past && !page.cursor && !pageError && seenCount === posts?.length) loadMore()
  }, [page, pageError, seenCount, posts?.length, loadMore])

  const toggleLike = useLikeToggle(current, setPosts)
  const inScope = displayScope === start
  const visiblePage = inScope ? page : start.page
  return {
    posts: visiblePosts ?? [], scope: start, loading: visiblePosts === null, error: inScope ? error : null,
    more: hasNextPage(visiblePage), loadingMore: inScope && loadingMore, pageError: inScope && pageError,
    caughtUp: !!visiblePage?.past, freshCount: visiblePage?.past ? visiblePage.freshCount ?? 0 : visiblePosts?.length ?? 0,
    awaitingHistory: !!visiblePage && !visiblePage.past && !visiblePage.cursor, loadMore, markSeen, toggleLike,
    refresh: refreshFeed,
  }
}
