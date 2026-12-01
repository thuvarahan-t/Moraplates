import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { Link } from '../components/NavLinks'
import MapView, { locate } from '../components/MapView'
import CropPhoto, { EditPhotoButton } from '../components/CropPhoto'
import { PHOTO_ACCEPT } from '../lib/crop'
import { usePhotoPick } from '../lib/usePhotoPick'
import { BackIcon, CameraIcon, PinIcon } from '../components/icons'
import { addCanteen, friendly } from '../data/queries'
import { CANTEEN_READS, GALLERY_READS, POST_READS } from '../data/readKeys'
import { useAuth } from '../lib/auth'
import { centreOf, useFx } from '../lib/fx'
import { DEFAULT_CANTEEN_HOURS, hourLabel } from '../lib/food'
import { usePost } from '../lib/post'
import { useSignInGate } from '../lib/useSignInGate'

const HOURS = Array.from({ length: 25 }, (_, h) => h)

/** Students add a canteen: name, where it is (text + map pin), hours, optional photo. */
export default function AddCanteen() {
  const { session, ready } = useAuth()
  const gate = useSignInGate()
  const navigate = useNavigate()
  const { invalidate } = usePost()
  const { toast, confetti } = useFx()

  const [f, setF] = useState({ name: '', location: '', knownFor: '', ...DEFAULT_CANTEEN_HOURS })
  const [spot, setSpot] = useState(null)
  const pic = usePhotoPick({ fixedAspect: 4 / 3 })
  const { photo, preview } = pic
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (ready) gate('to add a canteen') }, [ready, gate])

  const set = k => e => { setF(v => ({ ...v, [k]: e.target.type === 'select-one' ? +e.target.value : e.target.value })); setErr('') }

  const useMine = async () => {
    try { setSpot(await locate()); setErr('') } catch (e) { setErr(e.message) }
  }

  const submit = async e => {
    e.preventDefault()
    if(busy || pic.editing || pic.processing) return
    if (f.name.trim().length < 2) return setErr('Enter the canteen name.')
    if (f.location.trim().length < 2) return setErr('Say where it is, like "Behind the civil faculty".')
    if (f.closesAt <= f.opensAt) return setErr('Closing time must be after opening time.')
    if (!spot) return setErr('Tap the map to drop a pin where the canteen is.')
    if (!gate('to add a canteen')) return
    const submitter = e.nativeEvent.submitter ?? e.currentTarget
    setBusy(true)
    try {
      const {id,photoError} = await addCanteen(session.user.id, { ...f, name: f.name.trim(), location: f.location.trim(), knownFor: f.knownFor.trim(), lat: spot.lat, lng: spot.lng, photo })
      invalidate(...CANTEEN_READS, ...GALLERY_READS, ...POST_READS)
      const [x, y] = centreOf(submitter)
      confetti(x, y, 26)
      toast(photoError?'Canteen added; please retry its photo on the canteen page.':f.name.trim() + ' added. Now add its foods.')
      navigate(`/canteens/${id}`)
    } catch (e2) {
      setErr(friendly(e2))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="view"><div className="band"><div className="wrap narrow">
      <Link className="back" to="/canteens"><BackIcon />All canteens</Link>
      <div className="vh"><div><h2>Add a canteen</h2><p>Know a place that's missing? Put it on the map.</p></div></div>

      <form className="card formcard rise" noValidate onSubmit={submit}>
        <label className="fl"><span>Canteen name</span><input maxLength={50} placeholder="Wala canteen" value={f.name} onChange={set('name')} /></label>
        <label className="fl"><span>Where is it?</span><input maxLength={80} placeholder="Behind the civil faculty" value={f.location} onChange={set('location')} /></label>
        <div className="afr">
          <label className="fl"><span>Opens</span><select value={f.opensAt} onChange={set('opensAt')}>{HOURS.slice(0, 24).map(h => <option key={h} value={h}>{hourLabel(h)}</option>)}</select></label>
          <label className="fl"><span>Closes</span><select value={f.closesAt} onChange={set('closesAt')}>{HOURS.slice(1).map(h => <option key={h} value={h}>{h === 24 ? 'Midnight' : hourLabel(h)}</option>)}</select></label>
        </div>
        <label className="fl"><span>Known for <em>optional</em></span><input maxLength={40} placeholder="Chicken kottu" value={f.knownFor} onChange={set('knownFor')} /></label>

        <div className="fl">
          <span>Pin it on the map</span>
          <MapView value={spot} onPick={p => { setSpot(p); setErr('') }} height={300} />
          <div className="maprow">
            <small>{spot ? 'Pinned. Drag the pin to adjust.' : 'Tap the map where the canteen is.'}</small>
            <button type="button" className="mini" onClick={useMine}><PinIcon /> Use my location</button>
          </div>
        </div>

        {pic.editing ? <CropPhoto file={pic.original} initial={pic.edit} fixedAspect={4/3} onCancel={pic.closeEditor} onDone={pic.finishEdit}/> : <div className="photo-pick-wrap">
          <label className={'pick small' + (pic.processing ? ' busy' : '')}>
            {preview ? <><img src={preview} alt="Canteen" /><span className="chg">Change photo</span></>
              : <><CameraIcon /><span>{pic.processing ? 'Adding photo…' : <>Add a photo of the canteen <em>(optional)</em></>}</span></>}
            <input type="file" accept={PHOTO_ACCEPT} aria-label="Photo of the canteen" disabled={busy || pic.processing}
              onChange={e => { const x = e.target.files?.[0]; e.target.value=''; if (x) { setErr(''); pic.pick(x) } }} />
          </label>
          {preview && <EditPhotoButton label="Edit" onClick={pic.openEditor} disabled={busy || pic.processing} />}
        </div>}
        {pic.error && <p className="err" role="alert">{pic.error}</p>}

        <p className="err" role="alert">{err}</p>
        <button className="btn wide" disabled={busy || pic.editing || pic.processing}>{busy ? 'Adding…' : 'Add canteen'}</button>
        <p className="wl-note">You can add its foods and prices right after.</p>
      </form>
    </div></div></section>
  )
}
