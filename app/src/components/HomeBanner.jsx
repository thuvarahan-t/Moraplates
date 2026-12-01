import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Link } from './NavLinks'
import { Credit } from './Slideshow'
import ContentPhoto from './ContentPhoto'
import { TrashIcon } from './icons'
import { useQuery } from '../data/useQuery'
import { fetchHomeCanteenPhotos } from '../data/queries'
import { HOME_GALLERY_KEY } from '../data/readKeys'
import { homeCanteenSlides } from '../lib/food'
import { REDUCED_MOTION } from '../lib/motion'
import { supabase } from '../lib/supabase'
import { useCanteenRemoval } from '../lib/useCanteenRemoval'

const NEXT_PHOTO_MS = 5000
const scrollIndex = el => Math.round(el.scrollLeft / el.clientWidth)

export default function HomeBanner({ canteens }) {
  const { data: photos } = useQuery(HOME_GALLERY_KEY, fetchHomeCanteenPhotos, { enabled: !!supabase })
  const removal = useCanteenRemoval()
  const track = useRef(null)
  const removeButton = useRef(null)
  const target = useRef(null)
  const [at, setAt] = useState(0)
  const slides = homeCanteenSlides(canteens, photos)
  const count = slides.length
  const active = Math.min(at, count - 1)
  const activeSlide = slides[active]

  const move = useCallback(direction => {
    const el = track.current
    if (!el?.clientWidth || count < 2) return
    const current = Math.max(0, Math.min(target.current ?? scrollIndex(el), count - 1))
    const next = (current + direction + count) % count
    const wraps = current + direction !== next
    target.current = next
    el.scrollTo({ left: next * el.clientWidth, behavior: REDUCED_MOTION || wraps ? 'auto' : 'smooth' })
  }, [count])

  useEffect(() => {
    if (REDUCED_MOTION || count < 2) return
    const timer = setInterval(() => {
      if (!document.hidden && !removeButton.current?.matches(':hover, :focus') &&
          !track.current?.parentElement.querySelector(':focus-visible')) move(1)
    }, NEXT_PHOTO_MS)
    return () => clearInterval(timer)
  }, [active, count, move])

  if (!count) return null

  function updatePosition(event) {
    const el = event.currentTarget
    if (!el.clientWidth) return
    if (target.current !== null && Math.abs(el.scrollLeft - target.current * el.clientWidth) < 1) target.current = null
    setAt(Math.max(0, scrollIndex(el)))
  }

  function removeCurrentPhoto() {
    const { canteen, photo } = activeSlide
    if (photo.path) removal.removePhoto(photo, { confirmation: `Delete this slideshow photo for ${canteen.name}?` })
    else removal.removeCover(canteen)
  }

  return (
    <section className="bnr rise" aria-label="Canteen slideshow">
      <div className="bnr-track" ref={track} onScroll={updatePosition}
        onPointerDown={() => { target.current = null }} onWheel={() => { target.current = null }}>
        {slides.map(({ canteen, photo }, index) => {
          const near = Math.abs(index - active) <= 1 || (active === 0 && index === count - 1) || (active === count - 1 && index === 0)
          return (
            <Link key={photo.id} className="bnr-slide" to={`/canteens/${canteen.id}`}
              aria-label={index === active ? `${canteen.name}, see the canteen` : undefined}
              aria-hidden={index !== active}
              tabIndex={index === active ? undefined : -1}>
              {near ? (
                <ContentPhoto className="bnr-photo" src={photo.url} alt="" loading={index === active ? 'eager' : 'lazy'} />
              ) : (
                <div className="bnr-photo" aria-hidden="true" />
              )}
              {near && photo.by && <Credit name={photo.by} />}
              <div className="bnr-txt">
                <h2 aria-hidden={index !== active}>{canteen.name}</h2>
                <p aria-hidden={index !== active}>{canteen.knownFor ? `Known for ${canteen.knownFor.toLowerCase()} · ` : ''}{canteen.location}</p>
              </div>
            </Link>
          )
        })}
      </div>
      <p className="sr" aria-live="polite">{activeSlide.canteen.name}</p>
      {removal.allowed && (activeSlide.photo.path || activeSlide.canteen.photoPath) && (
        <button ref={removeButton} type="button" className="gbtn ptrash" disabled={removal.busy}
          aria-label={`Delete slideshow photo for ${activeSlide.canteen.name}`} title="Delete slideshow photo" onClick={removeCurrentPhoto}>
          <TrashIcon />
        </button>
      )}
      {count > 1 && <>
        <button className="bnr-arrow bnr-prev" type="button" aria-label="Previous photo" onClick={() => move(-1)}><ChevronLeft aria-hidden="true" /></button>
        <button className="bnr-arrow bnr-next" type="button" aria-label="Next photo" onClick={() => move(1)}><ChevronRight aria-hidden="true" /></button>
      </>}
    </section>
  )
}
