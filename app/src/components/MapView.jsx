import { lazy, useEffect, useState } from 'react'
import { ChunkBoundary, loadChunk } from '../lib/lazyChunk'
import GoogleMap from './GoogleMap'
import { hasGoogleMaps, loadGoogleMaps, onGoogleAuthFailure } from '../lib/googleMaps'
import { canteenMapLink } from '../lib/share'

/** University of Moratuwa, Katubedda. */
const LeafletMap = lazy(() => loadChunk(() => import('./LeafletMap')))

const CAMPUS = [6.7958, 79.9008]
const GOOGLE_CAMPUS = { lat: CAMPUS[0], lng: CAMPUS[1] }
const EMPTY_POINTS = []

export default function MapView({ points = EMPTY_POINTS, onOpen, value, onPick, height = 340, zoom = 17 }) {
  const [sdk, setSdk] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!hasGoogleMaps) return
    let live = true
    const unsubscribe = onGoogleAuthFailure(() => setFailed(true))
    loadGoogleMaps().then(loaded => { if (live) setSdk(loaded) }, () => { if (live) setFailed(true) })
    return () => { live = false; unsubscribe() }
  }, [])

  const props = { points, onOpen, value, onPick, height, zoom }
  const loading = <div className="map map-loading" style={{ height }} role="status">Loading map…</div>
  const location = points.length === 1 ? points[0] : GOOGLE_CAMPUS

  return (
    <>
      {hasGoogleMaps && !failed ? (sdk
        ? <GoogleMap sdk={sdk} campus={GOOGLE_CAMPUS} {...props} />
        : <div className="map map-loading" style={{ height }} role="status">Loading Google Maps…</div>)
        : <ChunkBoundary fallback={loading}><LeafletMap campus={CAMPUS} {...props} /></ChunkBoundary>}
      {!onPick && <a className="map-google-link mini" href={canteenMapLink(location)} target="_blank" rel="noreferrer">Open in Google Maps</a>}
    </>
  )
}

/** Re-centre helper for "Use my location". */
export function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This browser can't share your location."))
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => reject(new Error("Couldn't get your location. Tap the map instead.")),
      { enableHighAccuracy: true, timeout: 10000 },
    )
  })
}
