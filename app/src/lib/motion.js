/** Live prefers-reduced-motion flag; updates when the OS setting changes. */
export let REDUCED_MOTION =
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

const listeners = new Set()

export function subscribeReducedMotion(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

if (typeof matchMedia === 'function') {
  const query = matchMedia('(prefers-reduced-motion: reduce)')
  const sync = () => {
    REDUCED_MOTION = query.matches
    listeners.forEach(fn => fn(REDUCED_MOTION))
  }
  if (typeof query.addEventListener === 'function') query.addEventListener('change', sync)
  else query.addListener?.(sync)
}
