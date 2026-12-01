import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { CircleCheck, RefreshCw } from 'lucide-react'
import { Link } from './NavLinks'
import Dropdown from './Dropdown'
import People from './People'
import PeoplePeek from './PeoplePeek'
import PostCard from './PostCard'
import Loader from './Loader'
import { useFeed } from '../data/feed'
import { bumpMealPlates } from '../data/mealPlates'
import { computePostOrder, orderedPosts } from '../lib/feedOrder'
import { usePost } from '../lib/post'
import { usePullToRefresh } from '../lib/pullToRefresh'
import { REDUCED_MOTION } from '../lib/motion'

const SORTS = [
  { value: 'new', label: 'Latest' },
  { value: 'hot', label: 'Liked' },
  { value: 'following', label: 'Following' },
]

function usePostOrder(posts, freshCount, scope, sort) {
  const previous = useRef(null)
  const order = useMemo(() => {
    const next = computePostOrder({
      posts,
      freshCount,
      scope,
      sort,
      previous: previous.current,
    })
    previous.current = next
    return next
  }, [posts, freshCount, scope, sort])
  return orderedPosts(posts, order.ids)
}

export default function FeedSection({
  canteens,
  meal = null,
  pinCanteens = [],
  quietPinNames = [],
  highlightIds,
  onRefreshComplete,
}) {
  const { openPost } = usePost()
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('new')
  const filterLabelId = useId()
  const sortLabelId = useId()
  const feedEnd = useRef(null)
  const byId = Object.fromEntries(canteens.map(c => [c.id, c]))
  const pinOptions = pinCanteens.filter(Boolean)
  const canteenId = byId[filter]?.id
  const { posts, scope, loading, toggleLike, error, more, loadingMore, pageError, caughtUp, freshCount, awaitingHistory, loadMore, markSeen, refresh } = useFeed(canteenId)
  const feedSort = sort === 'following' ? 'new' : sort
  const ordered = usePostOrder(posts, freshCount, scope + ':' + sort, feedSort)
  const followingOrdered = sort === 'following'
    ? ordered.filter(post => post.viewerFollows)
    : ordered
  const fresh = followingOrdered.slice(0, sort === 'following' ? followingOrdered.length : freshCount)
  const past = sort === 'following' ? [] : followingOrdered.slice(freshCount)
  const canObserve = typeof IntersectionObserver === 'function'
  const highlight = highlightIds instanceof Set ? highlightIds : null
  const pendingBefore = useRef(null)
  const followingHunt = useRef(false)

  useEffect(() => {
    const target = feedEnd.current
    if (!canObserve || !target || !more || loadingMore || pageError) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) loadMore()
    }, { rootMargin: awaitingHistory ? '0px' : '0px 0px 1000px' })
    observer.observe(target)
    return () => observer.disconnect()
  }, [canObserve, more, loadingMore, pageError, awaitingHistory, loadMore])

  // Following: keep loading pages until followed posts appear or history ends.
  useEffect(() => {
    if (sort !== 'following' || loading || loadingMore || pageError) return
    if (fresh.length > 0 || !more) {
      followingHunt.current = false
      return
    }
    if (followingHunt.current) return
    followingHunt.current = true
    loadMore().finally(() => { followingHunt.current = false })
  }, [sort, loading, loadingMore, pageError, fresh.length, more, loadMore])

  useEffect(() => {
    if (!pendingBefore.current || loading) return
    if (posts == null) return
    const before = pendingBefore.current.before
    const ok = pendingBefore.current.ok
    pendingBefore.current = null
    onRefreshComplete?.(before, posts, { ok })
  }, [posts, loading, onRefreshComplete])

  const runRefresh = () => {
    pendingBefore.current = { before: new Set((posts ?? []).map(post => post.id)), ok: true }
    try {
      refresh()
      bumpMealPlates()
    } catch {
      pendingBefore.current = { before: pendingBefore.current.before, ok: false }
    }
  }

  const pull = usePullToRefresh({ onRefresh: runRefresh, disabled: loading })
  const pullOffset = (!REDUCED_MOTION && pull.pulling) ? Math.min(pull.dy * 0.25, 40) : 0

  const quietLabel = quietPinNames.length
    ? quietPinNames.length === 1
      ? `${quietPinNames[0]} still needs a ${meal?.label || 'meal'} photo`
      : quietPinNames.length === 2
        ? `${quietPinNames[0]} and ${quietPinNames[1]} still need a ${meal?.label || 'meal'} photo`
        : `${quietPinNames.slice(0, -1).join(', ')}, and ${quietPinNames.at(-1)} still need a ${meal?.label || 'meal'} photo`
    : null

  return (
    <div id="feed">
      {(pull.pulling || pull.dy > 0) && (
        <div className="ptr-hint" style={{ transform: pullOffset ? `translateY(${pullOffset}px)` : undefined }} role="status">
          {pull.ready ? 'Release to refresh' : 'Pull to refresh'}
        </div>
      )}
      <div className="feed-heading">
        <h2>{meal ? 'Plates' : 'Fresh plates'}</h2>
        <button type="button" className="mini" onClick={runRefresh} disabled={loading}><RefreshCw size={16}/> Refresh</button>
      </div>

      {meal && pinOptions.length > 0 ? (
        <div className="feed-pin-chips" role="group" aria-label="Filter by pin">
          <button type="button" className={'chip' + (filter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>All</button>
          {pinOptions.map(c => (
            <button key={c.id} type="button" className={'chip' + (filter === c.id ? ' on' : '')} onClick={() => setFilter(c.id)}>{c.name}</button>
          ))}
        </div>
      ) : (
        <div className="feed-filters">
          <span className="sr" id={filterLabelId}>Canteen</span>
          <Dropdown labelId={filterLabelId} value={canteenId ?? 'all'} onChange={setFilter}
            options={[{ value: 'all', label: 'All canteens' }, ...canteens.map(c => ({ value: c.id, label: c.name }))]} />
        </div>
      )}

      <div className="feed-sort-segments" role="group" aria-label="Sort posts" id={sortLabelId}>
        {SORTS.map(option => (
          <button
            key={option.value}
            type="button"
            className={'seg' + (sort === option.value ? ' on' : '')}
            aria-pressed={sort === option.value}
            onClick={() => setSort(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="mobile-people"><People compact /></div>
      {loading && <Loader label="Loading plates" />}
      {error && <div className="card empty"><h3>Couldn't load plates</h3><button className="btn sm" onClick={runRefresh}>Retry</button></div>}
      <div className="posts">
        {fresh.map((p, i) => (
          <div key={p.id} className={highlight?.has(p.id) ? 'post-new-flash' : undefined}>
            <PostCard post={p} canteen={byId[p.canteenId]} index={i} showFollow onLike={toggleLike} onSeen={markSeen} />
          </div>
        ))}
        {caughtUp && posts.length > 0 && sort !== 'following' && (
          <div className="feed-caught-up">
            <CircleCheck size={22} aria-hidden="true" />
            <div>
              <h3>You're all caught up</h3>
              {meal ? (
                <p>
                  {quietLabel
                    ? <>{quietLabel} — <a href="#v-home">back to open now</a>.</>
                    : pinCanteens.length
                      ? <>Check your pins for a {meal.label} photo — <a href="#v-home">back to open now</a>.</>
                      : <>Pin a canteen or <Link to="/canteens">find who’s open</Link> for {meal.label}.</>}
                </p>
              ) : (
                past.length > 0 && <p>Earlier today is below.</p>
              )}
            </div>
          </div>
        )}
        {caughtUp && meal && sort !== 'following' && <PeoplePeek />}
        {past.length > 0 && meal && <h3 className="feed-earlier-label">Earlier today</h3>}
        {past.map((p, i) => (
          <div key={p.id} className={highlight?.has(p.id) ? 'post-new-flash' : undefined}>
            <PostCard post={p} canteen={byId[p.canteenId]} index={freshCount + i} showFollow onLike={toggleLike} />
          </div>
        ))}
        {!loading && !error && !posts.length && (
          <div className="card empty rise">
            <h3>No plates yet</h3>
            <button className="btn sm" onClick={openPost}>Post your plate</button>
          </div>
        )}
        {!loading && !error && sort === 'following' && !more && !loadingMore && posts.length > 0 && !fresh.length && (
          <div className="card empty rise">
            <h3>No plates from people you follow</h3>
            <p>Follow students on the feed, then switch back here.</p>
          </div>
        )}
      </div>
      {more && <div ref={feedEnd} className="feed-page-status">
        {loadingMore && <p role="status">Loading more plates…</p>}
        {!loadingMore && (pageError || !canObserve) && (
          <button type="button" className="btn ghost wide" onClick={loadMore}>
            {pageError ? 'Retry loading plates' : 'Load more plates'}
          </button>
        )}
      </div>}
    </div>
  )
}
