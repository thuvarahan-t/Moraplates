import { useEffect, useRef, useState } from 'react'
import { tapHaptic } from './feedback'
import { REDUCED_MOTION } from './motion'

const PULL_START = 12
const PULL_TRIGGER = 72

/**
 * Page-level touch pull-to-refresh. Works at scrollY≈0 even when the feed is below a meal tray.
 * Returns { pulling, ready, dy } for an optional indicator.
 */
export function usePullToRefresh({ onRefresh, disabled = false } = {}) {
  const state = useRef({ active: false, y0: 0, dy: 0 })
  const onRefreshRef = useRef(onRefresh)
  onRefreshRef.current = onRefresh
  const [pull, setPull] = useState({ pulling: false, ready: false, dy: 0 })

  useEffect(() => {
    if (disabled || typeof window === 'undefined') return

    const onStart = e => {
      if (disabled || window.scrollY > 2) return
      const touch = e.touches?.[0]
      if (!touch) return
      state.current = { active: true, y0: touch.clientY, dy: 0 }
    }
    const onMove = e => {
      if (!state.current.active) return
      if (window.scrollY > 2) {
        state.current.active = false
        setPull({ pulling: false, ready: false, dy: 0 })
        return
      }
      const touch = e.touches?.[0]
      if (!touch) return
      const dy = Math.max(0, touch.clientY - state.current.y0)
      state.current.dy = dy
      if (dy > PULL_START) {
        // Only lock scroll once the PTR hint is visible.
        setPull({ pulling: true, ready: dy >= PULL_TRIGGER, dy })
        e.preventDefault()
      }
    }
    const onEnd = () => {
      if (!state.current.active) return
      const dy = state.current.dy
      const ready = dy >= PULL_TRIGGER
      state.current.active = false
      setPull({ pulling: false, ready: false, dy: 0 })
      if (ready) {
        tapHaptic(10)
        onRefreshRef.current?.()
      }
    }

    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchmove', onMove, { passive: false })
    document.addEventListener('touchend', onEnd)
    document.addEventListener('touchcancel', onEnd)
    return () => {
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', onEnd)
    }
  }, [disabled])

  return { ...pull, reducedMotion: REDUCED_MOTION }
}
