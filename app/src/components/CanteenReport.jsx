import { useId, useRef, useState } from 'react'
import { Camera, Flag } from 'lucide-react'
import { createCanteenReport, friendly } from '../data/queries'
import { useAuth } from '../lib/auth'
import { tapHaptic } from '../lib/feedback'
import { useFx } from '../lib/fx'
import { PHOTO_ACCEPT } from '../lib/crop'
import { usePhotoPick } from '../lib/usePhotoPick'
import { useSignInGate } from '../lib/useSignInGate'

export default function CanteenReport({ canteenId, onPosted }) {
  const headingId = useId()
  const formId = useId()
  const photoLabelId = useId()
  const trigger = useRef(null)
  const { session } = useAuth()
  const { toast } = useFx()
  const gate = useSignInGate()
  const pic = usePhotoPick()
  const [open, setOpen] = useState(false)
  const [reportType, setReportType] = useState('')
  const [caption, setCaption] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const close = () => {
    setOpen(false)
    setReportType('')
    setCaption('')
    setError('')
    pic.reset()
    trigger.current?.focus({ preventScroll: true })
  }

  const pickPhoto = event => {
    const file = event.currentTarget.files?.[0]
    if (!file) return
    pic.reset()
    pic.pick(file)
    setError('')
  }

  const submit = async event => {
    event.preventDefault()
    if (busy || pic.processing) return
    if (!reportType) return setError('Choose a report type.')
    if (!pic.photo) return setError('Attach a photo to submit your report.')
    if (!gate('to report a canteen issue')) return

    setBusy(true)
    setError('')
    try {
      await createCanteenReport(session.user.id, { canteenId, reportType, caption: caption.trim(), photo: pic.photo })
      close()
      onPosted()
      tapHaptic()
      toast('Report posted to the feed')
    } catch (err) {
      setError(friendly(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card canteen-report" aria-labelledby={headingId}>
      <div className="canteen-report-header">
        <div>
          <h3 id={headingId}>Report a canteen issue</h3>
          <p>Share a photo of a crowded canteen or a problem with your food.</p>
        </div>
        <button ref={trigger} className="btn sm ghost" type="button" aria-expanded={open} aria-controls={formId}
          aria-disabled={busy || pic.processing}
          onClick={() => {
            if (busy || pic.processing) return
            if (open) close()
            else if (gate('to report a canteen issue')) setOpen(true)
          }}>
          {open ? 'Cancel report' : <><Flag size={17} aria-hidden="true" />Report an issue</>}
        </button>
      </div>
      <div id={formId} hidden={!open}>
        {open && <form className="canteen-report-form" aria-labelledby={headingId} noValidate onSubmit={submit}>
          <div className="canteen-report-fields">
            <label className="fl">
              <span>Report type</span>
              <select required value={reportType} disabled={busy} onChange={event => {
                setReportType(event.currentTarget.value)
                setError('')
              }}>
                <option value="" disabled>Choose a report type</option>
                <option value="crowd">Crowded canteen</option>
                <option value="food_issue">Food issue</option>
              </select>
            </label>
            <label className="fl">
              <span>Details <em>(optional)</em></span>
              <textarea rows={3} maxLength={160} value={caption} disabled={busy}
                onChange={event => setCaption(event.currentTarget.value)} />
            </label>
          </div>
          <div className="canteen-report-photo">
            <span id={photoLabelId}>Report photo <em>(required)</em></span>
            <label className="pick small">
              {pic.preview
                ? <><img src={pic.preview} alt="Report photo preview" /><span className="chg">Change photo</span></>
                : <><Camera size={22} aria-hidden="true" /><span>{pic.processing ? 'Preparing photo…' : 'Attach a photo'}</span></>}
              <input type="file" accept={PHOTO_ACCEPT} aria-labelledby={photoLabelId} required onChange={pickPhoto}
                disabled={busy || pic.processing} />
            </label>
          </div>
          {(error || pic.error) && <p className="err" role="alert">{error || pic.error}</p>}
          <div className="canteen-report-actions">
            <p>Your report and photo will appear in the feed.</p>
            <button className="btn sm" type="submit" disabled={busy || pic.processing}>
              {busy ? 'Posting…' : 'Post report'}
            </button>
          </div>
        </form>}
      </div>
    </section>
  )
}
