import { useMemo, useRef } from 'react'
import { REDUCED_MOTION } from './motion'

const THRESHOLD = 88
const MAX_PULL = 160
const CONTROL = 'button, a, input, textarea, select, label, [role="button"]'

/**
 * Swipe-down-to-close on a sheet header/grabber.
 * Respects prefers-reduced-motion (no drag transform; still dismisses past threshold).
 * Ignores pointerdown that starts on interactive controls so Close buttons keep working.
 */
export function useSwipeDismissHandlers({ onDismiss, disabled = false } = {}) {
  const drag = useRef({ active: false, id: null, y0: 0, dy: 0, target: null })
  const onDismissRef = useRef(onDismiss)
  onDismissRef.current = onDismiss
  const disabledRef = useRef(disabled)
  disabledRef.current = disabled

  return useMemo(() => {
    const reset = () => {
      const state = drag.current
      if (state.target) {
        state.target.style.transform = ''
        state.target.style.transition = ''
      }
      state.active = false
      state.id = null
      state.dy = 0
      state.target = null
    }

    const onPointerDown = e => {
      if (disabledRef.current || !e.isPrimary || (e.button !== undefined && e.button !== 0)) return
      if (e.target?.closest?.(CONTROL)) return
      const state = drag.current
      state.active = true
      state.id = e.pointerId
      state.y0 = e.clientY
      state.dy = 0
      state.target = e.currentTarget.closest('dialog') || e.currentTarget
      try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch { /* ignore */ }
    }

    const onPointerMove = e => {
      const state = drag.current
      if (!state.active || e.pointerId !== state.id) return
      state.dy = Math.max(0, e.clientY - state.y0)
      if (REDUCED_MOTION || !state.target) return
      const pull = Math.min(MAX_PULL, state.dy)
      state.target.style.transition = 'none'
      state.target.style.transform = pull ? `translateY(${pull}px)` : ''
    }

    const finish = e => {
      const state = drag.current
      if (!state.active || (e && e.pointerId !== state.id)) return
      const dy = state.dy
      const sheet = state.target
      reset()
      if (dy >= THRESHOLD) {
        onDismissRef.current?.()
        return
      }
      if (sheet && !REDUCED_MOTION) {
        sheet.style.transition = 'transform .22s ease'
        sheet.style.transform = ''
      }
    }

    return {
      onPointerDown,
      onPointerMove,
      onPointerUp: finish,
      onPointerCancel: finish,
    }
  }, [])
}
