import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { prepareActionFeedback, tapHaptic } from '../lib/feedback'
import { centreOf, useFx } from '../lib/fx'
import { createPlate, updateOwnPost } from '../data/queries'
import { COMPOSER_MENU_KEY } from '../data/readKeys'
import { SAMPLE_CANTEENS, SAMPLE_FOODS } from '../data/sample'
import { useQuery } from '../data/useQuery'
import { CameraIcon, CloseIcon } from './icons'
import Dropdown from './Dropdown'
import CropPhoto, { EditPhotoButton } from './CropPhoto'
import { usePhotoPick } from '../lib/usePhotoPick'
import { usePostDraft } from '../lib/usePostDraft'
import StarRating, { starsToRating } from './StarRating'
import SideDishes from './SideDishes'

const NEW = '__new'
const RATING_STARS = { avoid: 2, okay: 3, super: 4 }
const ANDROID_CAPTURE = typeof navigator !== 'undefined' && /\bAndroid\b/i.test(navigator.userAgent)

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

export default function PostDialog(props) {
  const { request, onClose } = props
  const { ready, session } = useAuth()
  const { toast } = useFx()
  const navigate = useNavigate()
  const editPost = request.post
  const userId = session?.user.id
  const needsSignIn = ready && !!supabase && !session
  const wrongAuthor = !!editPost && !!session && userId !== editPost.userId

  useEffect(() => {
    if (needsSignIn) {
      onClose()
      navigate('/welcome')
      toast(editPost ? 'Sign in with your @uom.lk email to edit your post' : 'Sign in with your @uom.lk email to post')
    } else if (wrongAuthor) {
      onClose()
    }
  }, [needsSignIn, wrongAuthor, onClose, navigate, toast, editPost])

  if (!ready || needsSignIn || wrongAuthor) return null
  const owner = userId ?? 'demo'
  return <PostComposer key={`${owner}:${editPost?.id ?? 'new'}`} {...props} owner={owner} session={session} />
}

function PostComposer({ request, onClose, onPosted, onFoodAdded, owner, session }) {
  const dlg = useRef(null)
  const submitBtn = useRef(null)
  const nameInput = useRef(null)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { toast, confetti } = useFx()
  const editPost = request.post

  const draft = usePostDraft(editPost ? null : owner, {
    canteenId: request.canteenId,
    foodId: request.foodId,
    newName: '',
    newPrice: '',
    stars: RATING_STARS[editPost?.rating] ?? 0,
    caption: editPost?.caption ?? '',
    sideDishes: editPost?.sideDishes ?? [],
  })
  const { canteenId, foodId, newName, newPrice, stars, caption, sideDishes } = draft.fields
  const { updateFields, restoredPhoto, savePhoto } = draft
  const [openFood, setOpenFood] = useState(0)
  const pic = usePhotoPick({ onSelectionChange: editPost ? undefined : savePhoto })
  const { photo, preview, pick, restore } = pic
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const sharedPhotoPicked = useRef(null)
  const restoring = restoredPhoto === undefined
  const waitingForAction = busy || pic.processing
  const { data: menu, error: menuError } = useQuery(COMPOSER_MENU_KEY, loadMenu)

  useEffect(() => {
    if (restoredPhoto) restore(restoredPhoto)
  }, [restoredPhoto, restore])

  const pickFile = useCallback(file => {
    if (!file) return
    setErr('')
    void pick(file)
  }, [pick])

  useEffect(() => {
    if (restoring || waitingForAction || pic.editing || !request.sharedPhoto || sharedPhotoPicked.current === request.sharedPhoto) return
    sharedPhotoPicked.current = request.sharedPhoto
    pickFile(request.sharedPhoto)
  }, [restoring, waitingForAction, pic.editing, request.sharedPhoto, pickFile])

  useEffect(() => { if (!dlg.current.open) dlg.current.showModal() }, [])

  useEffect(() => {
    if (menuError) setErr("Couldn't load the menu. Check your connection.")
  }, [menuError])

  // Only foods from the chosen canteen. Nothing is pre-picked unless the dialog was opened from a canteen or dish.
  const cid = menu?.canteens.some(c => c.id === canteenId) ? canteenId : null
  const foods = menu?.foods.filter(f => f.canteenId === cid) ?? []
  const fid = foodId === NEW || foods.some(f => f.id === foodId) ? foodId : null

  useEffect(() => { if (fid === NEW) nameInput.current?.focus({ preventScroll: false }) }, [fid])

  const pickPhoto = e => {
    const f = e.target.files?.[0]
    e.target.value = ''
    pickFile(f)
  }

  const discardDraft = () => {
    if (!window.confirm('Discard this draft?')) return
    draft.clearDraft()
    dlg.current.close()
  }

  const submit = async e => {
    e.preventDefault()
    if (waitingForAction || pic.editing || restoring) return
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
    const savedSides = sideDishes.map(name => name.trim()).filter(Boolean)
    if (new Set(savedSides.map(name => name.toLowerCase())).size !== savedSides.length) {
      return setErr('Enter each side dish once.')
    }

    const confirmFeedback = editPost ? undefined : prepareActionFeedback('post')
    setBusy(true)
    setErr('')
    try {
      if (editPost) {
        const originalSides = editPost.sideDishes ?? []
        const changedSides = originalSides.length !== savedSides.length || originalSides.some((name, i) => name !== savedSides[i])
        const { photoCleanupFailed } = await updateOwnPost(editPost.id, session.user.id, {
          canteenId: cid, foodId: fid, rating: starsToRating(stars), caption: caption.trim(), photo,
          sideDishes: changedSides ? savedSides : undefined,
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
        updateFields({ foodId: foodRow })
        onFoodAdded()
      }
      await createPlate(session.user.id, {
        canteenId: cid, foodId: foodRow, rating: starsToRating(stars), caption: caption.trim(), photo, sideDishes: savedSides,
      })
      draft.clearDraft()

      const [x, y] = centreOf(submitBtn.current)
      confetti(x, y, 26)
      confirmFeedback?.()
      onPosted()
      onClose()
      navigate('/')
      toast('Plate posted to the feed')
    } catch (e2) {
      console.error(e2)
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
    <dialog id="dlg" className="pd" ref={dlg} aria-labelledby="dlgT" onClose={onClose}
      onCancel={e => { if (waitingForAction) e.preventDefault() }}
      onClick={e => !waitingForAction && e.target === dlg.current && dlg.current.close()}>
      <form id="pf" noValidate onSubmit={submit}>
        <div className="dh">
          <h2 id="dlgT">{editPost ? 'Edit your post' : 'Post your plate'}</h2>
          <button type="button" className="x" aria-label="Close" disabled={waitingForAction} onClick={() => dlg.current.close()}>
            <CloseIcon />
          </button>
        </div>

        <div className="pf-body">
          {pic.editing ? <CropPhoto file={pic.original} initial={pic.edit} onCancel={pic.closeEditor} onDone={pic.finishEdit} /> : (
            <div className="pf-top">
              <div className="pf-photo-wrap">
                <label className={'pick pf-photo' + (displayedPhoto ? ' has' : '') + (pic.processing ? ' busy' : '')}>
                  {displayedPhoto ? <><img src={displayedPhoto} alt="Your plate" /><span className="chg">Change</span></>
                    : <><CameraIcon /><span>{pic.processing ? 'Adding…' : ANDROID_CAPTURE ? 'Choose photo' : 'Add photo'}</span></>}
                  <input type="file" accept="image/*" onChange={pickPhoto} disabled={waitingForAction || restoring} aria-label="Photo of your plate" />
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
                    onChange={v => { updateFields({ canteenId: v, foodId: null }); setErr(''); setOpenFood(n => n + 1) }}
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
                      onPick: q => { updateFields({ foodId: NEW, newName: q || newName }); setErr('') },
                    } : undefined}
                    onChange={v => { updateFields({ foodId: v }); setErr('') }}
                  />
                </div>
              </div>
              {ANDROID_CAPTURE && (
                <label className="mini pf-camera">
                  <CameraIcon size={18} />
                  Take photo
                  <input type="file" accept="image/*" capture="environment" onChange={pickPhoto}
                    disabled={waitingForAction || restoring} aria-label="Take photo" />
                </label>
              )}
            </div>
          )}

          {editPost?.photo && photo && !pic.editing && (
            <button type="button" className="mini pf-keep-photo" disabled={busy || pic.processing} onClick={pic.reset}>Keep original photo</button>
          )}

          {fid === NEW && !pic.editing && (
            <div className="newf pf-new">
              <label className="fl"><span>New food name</span><input ref={nameInput} maxLength={40} placeholder="Cheese kottu" value={newName} onChange={e => { updateFields({ newName: e.target.value }); setErr('') }} /></label>
              <label className="fl pf-price"><span>Price (Rs)</span><input type="number" min="1" max="5000" inputMode="numeric" placeholder="450" value={newPrice} onChange={e => { updateFields({ newPrice: e.target.value }); setErr('') }} /></label>
            </div>
          )}

          {fid && !pic.editing && <SideDishes dishes={sideDishes} disabled={busy}
            onChange={dishes => { updateFields({ sideDishes: dishes }); setErr('') }} />}

          <StarRating value={stars} onChange={n => { updateFields({ stars: n }); setErr('') }} disabled={busy} />

          <label className="fl pf-say">
            <span>Say something <em>{caption.length}/160</em></span>
            <textarea maxLength={160} rows={2} placeholder="Spicy? Cold? Worth the queue?" value={caption} disabled={busy} onChange={e => updateFields({ caption: e.target.value })} />
          </label>
        </div>

        <div className="pf-foot">
          {(err || pic.error) && <p className="err" role="alert">{err || pic.error}</p>}
          {draft.warning && <p className="pf-draft-warning" role="status">{draft.warning}</p>}
          <button className="btn wide" type="submit" ref={submitBtn} disabled={waitingForAction || restoring || !menu || pic.editing}>
            {editPost ? (busy ? 'Saving…' : 'Save changes') : (busy ? 'Posting…' : 'Post to feed')}
          </button>
          {draft.hasDraft && <button className="mini pf-discard" type="button" disabled={waitingForAction} onClick={discardDraft}>Discard draft</button>}
        </div>
      </form>
    </dialog>
  )
}
