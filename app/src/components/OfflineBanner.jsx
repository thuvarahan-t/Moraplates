import { useEffect, useState } from 'react'

/** Thin top banner when the device is offline or a route chunk failed to load. */
export default function OfflineBanner() {
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine)
  const [chunkFail, setChunkFail] = useState(false)

  useEffect(() => {
    const goOffline = () => setOffline(true)
    const goOnline = () => { setOffline(false); setChunkFail(false) }
    addEventListener('offline', goOffline)
    addEventListener('online', goOnline)
    const onChunk = () => setChunkFail(true)
    addEventListener('moraplates:chunk-error', onChunk)
    return () => {
      removeEventListener('offline', goOffline)
      removeEventListener('online', goOnline)
      removeEventListener('moraplates:chunk-error', onChunk)
    }
  }, [])

  if (!offline && !chunkFail) return null
  return (
    <div className="offline-banner" role="status">
      {offline
        ? 'You are offline. Some pages may be unavailable until you reconnect.'
        : "Couldn't load part of MoraPlates. Check your connection."}
      {!offline && (
        <button type="button" className="offline-banner-retry" onClick={() => location.reload()}>Retry</button>
      )}
    </div>
  )
}