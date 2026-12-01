import { useEffect, useState } from 'react'
import { ArrowDown, LoaderCircle, RefreshCw } from 'lucide-react'
import { tapHaptic } from '../lib/feedback'
import '../styles/feed-pull-refresh.css'

const DIRECTION_SLOP = 6
const REFRESH_DISTANCE = 72
const MIN_SPINNER_MS = 300

function atPageTop() {
  return Math.abs(window.scrollY) <= 1 && Math.abs((window.visualViewport?.scale ?? 1) - 1) < .01
}

export default function FeedPullRefresh({ region, loading, refresh }) {
  const [distance, setDistance] = useState(0)
  const [startedAt, setStartedAt] = useState(null)
  const refreshing = startedAt !== null

  useEffect(() => {
    if (loading || !refreshing) return
    const delay = Math.max(0, startedAt + MIN_SPINNER_MS - Date.now())
    const timer = setTimeout(() => setStartedAt(null), delay)
    return () => clearTimeout(timer)
  }, [loading, refreshing, startedAt])

  useEffect(() => {
    const surface = region.current
    if (loading || refreshing || !surface) {
      setDistance(0)
      return
    }
    let gesture = null

    function cancel() {
      if (!gesture) return
      gesture = null
      surface.removeEventListener('touchmove', move)
      setDistance(0)
    }

    function cancelMultiTouch(event) {
      if (event.touches.length !== 1) cancel()
    }

    function start(event) {
      if (gesture || event.defaultPrevented || event.touches.length !== 1 || !atPageTop()) return
      if (event.target.closest('button, input, textarea, select, [contenteditable], .dd-pop')) return
      const touch = event.touches[0]
      gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, distance: 0, claimed: false }
      surface.addEventListener('touchmove', move, { passive: false })
    }

    function move(event) {
      const touch = event.touches[0]
      if (event.touches.length !== 1 || touch.identifier !== gesture.id || !atPageTop()) return cancel()
      const horizontal = Math.abs(touch.clientX - gesture.x)
      const downward = touch.clientY - gesture.y
      if (!gesture.claimed && Math.max(horizontal, Math.abs(downward)) < DIRECTION_SLOP) return
      if (!event.cancelable || event.defaultPrevented || downward <= 0 || horizontal >= downward) return cancel()

      event.preventDefault()
      gesture.claimed = true
      gesture.distance = Math.min(downward, REFRESH_DISTANCE)
      setDistance(gesture.distance)
    }

    function end(event) {
      if (!gesture || event.changedTouches[0]?.identifier !== gesture.id) return
      const shouldRefresh = event.touches.length === 0 && gesture.distance >= REFRESH_DISTANCE && atPageTop()
      if (gesture.claimed && event.cancelable) event.preventDefault()
      cancel()
      if (shouldRefresh) {
        setStartedAt(Date.now())
        tapHaptic()
        refresh()
      }
    }

    surface.addEventListener('touchstart', start, { passive: true })
    surface.addEventListener('touchend', end, { passive: false })
    surface.addEventListener('touchcancel', cancel, { passive: true })
    document.addEventListener('touchstart', cancelMultiTouch, { passive: true })
    document.addEventListener('visibilitychange', cancel)
    window.addEventListener('blur', cancel)
    return () => {
      surface.removeEventListener('touchstart', start)
      surface.removeEventListener('touchmove', move)
      surface.removeEventListener('touchend', end)
      surface.removeEventListener('touchcancel', cancel)
      document.removeEventListener('touchstart', cancelMultiTouch)
      document.removeEventListener('visibilitychange', cancel)
      window.removeEventListener('blur', cancel)
    }
  }, [region, loading, refresh, refreshing])

  if (!distance && !refreshing) return null
  const phase = refreshing ? 'refreshing' : distance >= REFRESH_DISTANCE ? 'ready' : 'pulling'
  const Icon = refreshing ? LoaderCircle : phase === 'ready' ? RefreshCw : ArrowDown
  return (
    <div className="feed-pull-indicator" data-phase={phase}
      style={{ '--feed-pull-offset': `${refreshing ? 24 : Math.round(distance / 3)}px` }}>
      <Icon size={19} aria-hidden="true" />
      {refreshing && <span className="sr" role="status">Refreshing plates…</span>}
    </div>
  )
}
