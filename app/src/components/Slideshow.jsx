import { useEffect, useRef, useState } from 'react'
import ContentPhoto from './ContentPhoto'
import { REDUCED_MOTION, subscribeReducedMotion } from '../lib/motion'

/**
 * Cross-fading photo slideshow that fills its (position:relative) parent.
 * Only the active slide and its neighbours mount real photos.
 * `children(current, index, goTo)` renders overlays such as the credit chip and dots.
 */
export default function Slideshow({ photos, interval = 4500, children }) {
  const [i, setI] = useState(0)
  const [reduceMotion, setReduceMotion] = useState(() => REDUCED_MOTION)
  const slides = useRef(null)
  const n = photos.length

  useEffect(() => subscribeReducedMotion(setReduceMotion), [])

  useEffect(() => {
    if (reduceMotion || n < 2) return
    const t = setInterval(() => {
      if (!document.hidden && !slides.current?.parentElement.matches(':hover, :focus-within')) setI(x => (x + 1) % n)
    }, interval)
    return () => clearInterval(t)
  }, [n, interval, reduceMotion])

  const idx = n ? i % n : 0
  const current = n ? photos[idx] : null
  return (
    <>
      <div ref={slides} className="slides" aria-hidden="true">
        {photos.map((p, k) => {
          const near = Math.abs(k - idx) <= 1 || (idx === 0 && k === n - 1) || (idx === n - 1 && k === 0)
          if (!near) return <div key={p.id} className="slide-placeholder" />
          return <ContentPhoto key={p.id} src={p.url} alt="" className={k === idx ? 'on' : undefined} loading={k === idx ? 'eager' : 'lazy'} />
        })}
      </div>
      {current && (
        <p className="sr" aria-live="polite">
          Photo {idx + 1} of {n}{current.by ? ` by ${current.by}` : ''}
        </p>
      )}
      {current && children?.(current, idx, setI)}
    </>
  )
}

/** Small "who added this" chip for the corner of a photo. */
export const Credit = ({ name }) => <span className="credit">Photo by {name}</span>

/** Dot indicators; clickable when goTo is given. */
export function Dots({ count, index, goTo, label = 'photo' }) {
  if (count < 2) return null
  return (
    <span className="dots">
      {Array.from({ length: count }, (_, k) => (
        <button key={k} type="button" className={k === index ? 'on' : undefined} aria-label={`Show ${label} ${k + 1}`} aria-current={k === index ? 'true' : undefined}
          onClick={e => { e.preventDefault(); e.stopPropagation(); goTo?.(k) }} />
      ))}
    </span>
  )
}
