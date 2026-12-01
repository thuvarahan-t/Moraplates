import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import ContentPhoto from './ContentPhoto'
import { fetchPosts } from '../data/queries'
import { samplePosts } from '../data/feed'
import { useAuth } from '../lib/auth'
import { tapHaptic } from '../lib/feedback'
import { percent, totalRatings } from '../lib/food'
import { timeAgo } from '../lib/format'
import { REDUCED_MOTION } from '../lib/motion'
import { usePost } from '../lib/post'
import { supabase } from '../lib/supabase'
import { useSwipeDismissHandlers } from '../lib/swipeDismiss'
import '../styles/dish-sheet.css'

export default function DishConfidenceSheet({ food, canteen, photos: seedPhotos = [], onClose }) {
  const titleId = useId()
  const dlg = useRef(null)
  const { openPost } = usePost()
  const { session } = useAuth()
  const navigate = useNavigate()
  const [photos, setPhotos] = useState(seedPhotos)
  const total = totalRatings(food)
  const superPct = total ? percent(food, 'superCount') : 0
  const okayPct = total ? percent(food, 'okayCount') : 0
  const avoidPct = total ? percent(food, 'avoidCount') : 0

  const swipe = useSwipeDismissHandlers({ onDismiss: onClose })

  useEffect(() => {
    tapHaptic()
    const node = dlg.current
    if (!node) return
    if (!node.open) node.showModal()
    const onCancel = e => { e.preventDefault(); onClose() }
    node.addEventListener('cancel', onCancel)
    return () => node.removeEventListener('cancel', onCancel)
  }, [onClose])

  useEffect(() => {
    let live = true
    const load = async () => {
      try {
        const rows = supabase
          ? await fetchPosts(session?.user?.id, { canteenId: canteen.id, foodId: food.id, limit: 3 })
          : samplePosts().filter(p => p.foodId === food.id && p.canteenId === canteen.id).slice(0, 3)
        if (!live) return
        setPhotos(rows.filter(p => p.photo).map(p => ({ id: p.id, photo: p.photo, createdAt: p.createdAt })))
      } catch {
        if (live && seedPhotos.length) setPhotos(seedPhotos)
      }
    }
    load()
    return () => { live = false }
  }, [canteen.id, food.id, session?.user?.id])

  const postMine = () => {
    tapHaptic()
    onClose()
    openPost(canteen.id, food.id)
  }

  const openFood = () => {
    onClose()
    navigate(`/canteens/${canteen.id}/foods/${food.id}`)
  }

  return (
    <dialog
      ref={dlg}
      className={'dish-sheet' + (REDUCED_MOTION ? '' : ' dish-sheet-anim')}
      aria-labelledby={titleId}
      onClick={e => { if (e.target === dlg.current) onClose() }}
    >
      <form method="dialog" className="dish-sheet-panel" onSubmit={e => e.preventDefault()}>
        <div className="dish-sheet-grabber" aria-hidden="true" {...swipe} />
        <header {...swipe}>
          <div>
            <h2 id={titleId}>{food.name}</h2>
            <p>Rs {food.price} · {canteen.name}</p>
          </div>
          <button
            type="button"
            className="mini"
            onPointerDown={e => e.stopPropagation()}
            onClick={onClose}
          >Close</button>
        </header>

        {total === 0 ? (
          <p className="dish-sheet-empty">No ratings yet</p>
        ) : (
          <>
            <div className="dish-sheet-split" role="group" aria-label="Rating split">
              <div className="super"><b>{superPct}%</b><span>Super</span></div>
              <div className="okay"><b>{okayPct}%</b><span>Okay</span></div>
              <div className="avoid"><b>{avoidPct}%</b><span>Avoid</span></div>
            </div>
            <p className="dish-sheet-sample">{total} rating{total === 1 ? '' : 's'}</p>
          </>
        )}

        {photos.length > 0 && (
          <div className="dish-sheet-photos">
            {photos.slice(0, 3).map(photo => (
              <figure key={photo.id}>
                <ContentPhoto src={photo.photo || photo.url} alt="" loading="lazy" />
                <figcaption>{timeAgo(photo.createdAt)}</figcaption>
              </figure>
            ))}
          </div>
        )}

        <div className="dish-sheet-actions">
          <button type="button" className="btn" onClick={postMine}>This is my plate</button>
          <button type="button" className="btn ghost" onClick={openFood}>See all plates</button>
        </div>
      </form>
    </dialog>
  )
}
