import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { tapHaptic } from '../lib/feedback'
import { centreOf, useFx } from '../lib/fx'
import { uploadPhoto } from '../lib/photos'
import { updateOwnPost } from '../data/queries'
import { fetchPlatesByCanteenSince } from '../data/mealPlates'
import { COMPOSER_MENU_KEY } from '../data/readKeys'
import { SAMPLE_CANTEENS, SAMPLE_FOODS } from '../data/sample'
import { useQuery } from '../data/useQuery'
import { badgesFor } from '../lib/badges'
import { currentMealWindow, mealWindowStartedAt } from '../lib/mealWindow'
import { clearHeadingPostNudge, markLunchEngagement } from '../lib/lunchStreak'
import { ordinal } from '../lib/ordinal'
import { CameraIcon, CloseIcon } from './icons'
import Dropdown from './Dropdown'
import CropPhoto, { EditPhotoButton } from './CropPhoto'
import { PHOTO_ACCEPT } from '../lib/crop'
import { usePhotoPick } from '../lib/usePhotoPick'
import { useSwipeDismissHandlers } from '../lib/swipeDismiss'
import StarRating, { starsToRating } from './StarRating'

async function postPayoffCopy(canteenId, canteenName, userId) {
  const meal = currentMealWindow()
  const place = canteenName || 'campus'
  let badgeBit = ''
  if (userId && supabase) {
    try {
      const { data } = await supabase.from('profile_stats').select('*').eq('user_id', userId).maybeSingle()
      const next = badgesFor(data).find(b => !b.earned)
      if (next) badgeBit = ` · ${next.name} ${next.have}/${next.goal}`
    } catch { /* ignore */ }
  }
  if (!meal) return `Plate posted at ${place}${badgeBit}`
  let count = 1
  try {
    const counts = await fetchPlatesByCanteenSince(mealWindowStartedAt(meal))
    count = Math.max(1, counts.get(canteenId) ?? 1)
  } catch { /* keep 1 */ }
  return `You’re the ${ordinal(count)} plate at ${place} this ${meal.label}${badgeBit}`
}

const NEW = '__new'
const RATING_STARS = { avoid: 2, okay: 3, super: 4 }

async function loadMenu() {
  if (!supabase) return { canteens: SAMPLE_CANTEENS, foods: SAMPLE_FOODS }
  const [c, f] = await Promise.all([
    supabase.from('canteens').select('id, name, location, colour').order('name'),
    supabase.from('foods').select('id, canteen_id, name, price').order('name'),
  ])
  if (c.error || f.error) throw c.error || f.error
  return { canteens: c.data.map(x => ({ id: x.id, name: x.name, location: x.location, colour: x.colour })), foods: f.data.map(x => ({ id: x.id, canteenId: x.canteen_id, name: x.name, price: x.price })) }
}

/** Turns Supabase errors into something a student can act on. */
function friendly(e) {
  if (e?.code === '42501' || /row-level security/i.test(e?.message ?? '')) return 'Only @uom.lk accounts can post.'
  if (e?.code === '23505') return 'That food is already on the menu. Pick it from the list.'
  return e?.message || 'Something went wrong. Try again.'
}

export default function PostDialog({ request, onClose, onPosted, onFoodAdded }) {
  const dlg = useRef(null)
  const submitBtn = useRef(null)
  const nameInput = useRef(null)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { session, ready } = useAuth()
  const { toast, confetti } = useFx()
  const editPost = request.post

  const [canteenId, setCanteenId] = useState(request.canteenId)
  const [foodId, setFoodId] = useState(request.foodId)
  const [openFood, setOpenFood] = useState(0)
  const [newName, setNewName] = useState('')
  const [newPrice, setNewPrice] = useState('')
  const [stars, setStars] = useState(RATING_STARS[editPost?.rating] ?? 0)
  const [caption, setCaption] = useState(editPost?.caption ?? '')
  const pic = usePhotoPick()
  const { photo, preview } = pic
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const swipe = useSwipeDismissHandlers({
    disabled: busy || pic.editing || pic.processing,
    onDismiss: () => { if (!busy) dlg.current?.close() },
  })

  // Wait for the access check before treating a missing session as signed out.
  const needsSignIn = supabase && ready && !session
  const wrongAuthor = editPost && session?.user.id !== editPost.userId
  const { data: menu, error: menuError } = useQuery(COMPOSER_MENU_KEY, loadMenu, { enabled: ready && !needsSignIn && !wrongAuthor })
  useEffect(() => {
    if (!needsSignIn) return
    onClose()
    navigate('/welcome')
    toast(editPost ? 'Sign in with your @uom.lk email to edit your post' : 'Sign in with your @uom.lk email to post')
  }, [needsSignIn, onClose, navigate, toast, editPost])

  useEffect(() => {
    if (!ready || needsSignIn) return
    if (wrongAuthor) { onClose(); return }
    dlg.current?.showModal()
  }, [ready, needsSignIn, wrongAuthor, onClose])

  useEffect(() => {
    const sheet = dlg.current
    if (!sheet) return
    const viewport = window.visualViewport
    if (!viewport) return
    const positionSheet = () => {
      sheet.style.setProperty('--pd-viewport-height', `${viewport.height}px`)
      sheet.style.setProperty('--pd-viewport-bottom', `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`)
    }
    positionSheet()
    viewport.addEventListener('resize', positionSheet)
    viewport.addEventListener('scroll', positionSheet)
    return () => {
      viewport.removeEventListener('resize', positionSheet)
      viewport.removeEventListener('scroll', positionSheet)
    }
  }, [ready, needsSignIn, wrongAuthor])

  useEffect(() => {
    if (menuError) setErr("Couldn't load the menu. Check your connection.")
  }, [menuError])

  // Only foods from the chosen canteen. Nothing is pre-picked unless the dialog was opened from a canteen or dish.
  const cid = menu?.canteens.some(c => c.id === canteenId) ? canteenId : null
  const foods = menu?.foods.filter(f => f.canteenId === cid) ?? []
  const fid = foodId === NEW || foods.some(f => f.id === foodId) ? foodId : null

  useEffect(() => { if (fid === NEW) nameInput.current?.focus({ preventScroll: false }) }, [fid])

  if (!ready || needsSignIn || wrongAuthor) return null

  const pickPhoto = e => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setErr('')
    pic.pick(f)
  }

  const submit = async e => {
    e.preventDefault()
    if (busy || pic.editing || pic.processing) return
    if (!photo && !editPost) return setErr('Add a photo of your plate.')
    if (!cid) return setErr('Choose the canteen.')
    if (!fid) return setErr('Choose what you ate, or add it.')
    const price = Math.round(+newPrice)
    if (fid === NEW) {
      if (!newName.trim()) return setErr('Enter the food name.')
      if (!(price > 0 && price <= 5000)) return setErr('Enter a price between Rs 1 and Rs 5000.')
    }
    if (!stars) return setErr('Give it 1 to 5 stars.')
    if (!supabase) return setErr('Posting needs a Supabase project. Add keys to .env.')

    setBusy(true)
    setErr('')
    let uploadedPath = null
    try {
      if (editPost) {
        const { photoCleanupFailed } = await updateOwnPost(editPost.id, session.user.id, {
          canteenId: cid, foodId: fid, rating: starsToRating(stars), caption: caption.trim(), photo,
        })
        const savedPath = `/posts/${editPost.id}`
        tapHaptic()
        onPosted()
        onClose()
        if (pathname !== savedPath) navigate(savedPath)
        toast(photoCleanupFailed ? 'Post updated. The previous photo could not be removed.' : 'Post updated')
        return
      }

      let foodRow = fid
      if (fid === NEW) {
        const { data, error } = await supabase.from('foods').insert({ canteen_id: cid, name: newName.trim(), price }).select('id').single()
        if (error) throw error
        foodRow = data.id
        setFoodId(foodRow)
        onFoodAdded()
      }
      uploadedPath = await uploadPhoto(session.user.id, photo)
      const { error } = await supabase.from('posts').insert({ canteen_id: cid, food_id: foodRow, rating: starsToRating(stars), caption: caption.trim(), photo_path: uploadedPath })
      if (error) throw error
      uploadedPath = null

      const [x, y] = centreOf(submitBtn.current)
      confetti(x, y, 26)
      tapHaptic(18)
      const canteenName = menu?.canteens.find(c => c.id === cid)?.name
      await markLunchEngagement(session.user.id)
      clearHeadingPostNudge(session.user.id, cid)
      const payoff = await postPayoffCopy(cid, canteenName, session.user.id)
      onPosted()
      onClose()
      navigate('/')
      toast(payoff)
    } catch (e2) {
      if (uploadedPath) await supabase.storage.from('photos').remove([uploadedPath])
      if (import.meta.env.DEV) console.error(e2)
      if (editPost && e2.code === '23503') setErr('That food is no longer available at this canteen. Choose another.')
      else if (editPost && e2.code === '42501') setErr(e2.message)
      else setErr(friendly(e2))
    } finally {
      setBusy(false)
    }
  }

  const canteen = menu?.canteens.find(c => c.id === cid)
  const displayedPhoto = preview || editPost?.photo

  return (
    <dialog id="dlg" className="pd" ref={dlg} aria-labelledby="dlgT" onClose={onClose} onCancel={e=>{if(busy)e.preventDefault()}} onClick={e => !busy && e.target === dlg.current && dlg.current.close()}>
      <form id="pf" noValidate onSubmit={submit}>
        <div className="dh">
          <div className="pd-grabber" aria-hidden="true" {...swipe} />
          <h2 id="dlgT">{editPost ? 'Edit your post' : 'Post your plate'}</h2>
          <button
            type="button"
            className="x"
            aria-label="Close"
            disabled={busy}
            onPointerDown={e => e.stopPropagation()}
            onClick={() => dlg.current?.close()}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="pf-body">
          {pic.editing ? <CropPhoto file={pic.original} initial={pic.edit} onCancel={pic.closeEditor} onDone={pic.finishEdit} /> : (
            <div className="pf-top">
              <div className="pf-photo-wrap">
                <label className={'pick pf-photo' + (displayedPhoto ? ' has' : '') + (pic.processing ? ' busy' : '')}>
                  {displayedPhoto ? <><img src={displayedPhoto} alt="Your plate" /><span className="chg">Change</span></>
                    : <><CameraIcon /><span>{pic.processing ? 'Adding…' : 'Add photo'}</span></>}
                  <input type="file" accept={PHOTO_ACCEPT} onChange={pickPhoto} disabled={busy || pic.processing} aria-label="Photo of your plate" />
                </label>
                {preview && <EditPhotoButton onClick={pic.openEditor} disabled={busy || pic.processing} />}
              </div>
              <div className="pf-where">
                <div className="fl">
                  <span id="pf-canteen">Canteen</span>
                  <Dropdown
                    labelId="pf-canteen" value={cid} disabled={!menu || busy} searchable
                    placeholder={!menu ? (err ? 'Unavailable' : 'Loading…') : 'Where did you eat?'}
                    searchPlaceholder="Search canteens" emptyText="No canteen by that name"
                    options={(menu?.canteens ?? []).map(c => ({ value: c.id, label: c.name, sub: c.location, dot: c.colour }))}
                    onChange={v => { setCanteenId(v); setFoodId(null); setErr(''); setOpenFood(n => n + 1) }}
                  />
                </div>
                <div className="fl">
                  <span id="pf-food">Food</span>
                  <Dropdown
                    labelId="pf-food" value={fid} disabled={!cid || busy} searchable openSignal={openFood}
                    placeholder={cid ? 'What did you eat?' : 'Pick a canteen first'}
                    searchPlaceholder={`Search ${canteen?.name ?? ''} menu`} emptyText="Not on this menu yet"
                    options={[
                      ...foods.map(f => ({ value: f.id, label: f.name, sub: 'Rs ' + f.price })),
                      ...(fid === NEW ? [{ value: NEW, label: newName.trim() || 'New food', sub: 'Adding to the menu' }] : []),
                    ]}
                    action={!editPost ? {
                      label: q => (q ? `+ Add “${q}”` : '+ Add a new food'),
                      sub: foods.length ? 'Not on the list? Add it to the menu' : 'No foods here yet. Add the first one',
                      onPick: q => { setFoodId(NEW); if (q) setNewName(q); setErr('') },
                    } : undefined}
                    onChange={v => { setFoodId(v); setErr('') }}
                  />
                </div>
              </div>
            </div>
          )}

          {editPost?.photo && photo && !pic.editing && (
            <button type="button" className="mini pf-keep-photo" disabled={busy || pic.processing} onClick={pic.reset}>Keep original photo</button>
          )}

          {fid === NEW && !pic.editing && (
            <div className="newf pf-new">
              <label className="fl"><span>New food name</span><input ref={nameInput} maxLength={40} placeholder="Cheese kottu" value={newName} onChange={e => { setNewName(e.target.value); setErr('') }} /></label>
              <label className="fl pf-price"><span>Price (Rs)</span><input type="number" min="1" max="5000" inputMode="numeric" placeholder="450" value={newPrice} onChange={e => { setNewPrice(e.target.value); setErr('') }} /></label>
            </div>
          )}

          <StarRating value={stars} onChange={n => { setStars(n); setErr('') }} disabled={busy} />

          <label className="fl pf-say">
            <span>Say something <em>{caption.length}/160</em></span>
            <textarea maxLength={160} rows={2} placeholder="Spicy? Cold? Worth the queue?" value={caption} disabled={busy} onChange={e => setCaption(e.target.value)} />
          </label>
        </div>

        <div className="pf-foot">
          {(err || pic.error) && <p className="err" role="alert">{err || pic.error}</p>}
          <button className="btn wide" type="submit" ref={submitBtn} disabled={busy || !menu || pic.editing || pic.processing}>
            {editPost ? (busy ? 'Saving…' : 'Save changes') : (busy ? 'Posting…' : 'Post to feed')}
          </button>
        </div>
      </form>
    </dialog>
  )
}
