import { Component, Suspense } from 'react'

const RETRY_KEY = 'moraplates-chunk-reload'

class ChunkLoadError extends Error {}

export async function loadChunk(importChunk) {
  try {
    return await importChunk()
  } catch (error) {
    if (import.meta.env.PROD && navigator.onLine) {
      try {
        const path = location.pathname + location.search
        if (sessionStorage.getItem(RETRY_KEY) !== path) {
          sessionStorage.setItem(RETRY_KEY, path)
          location.reload()
        }
      } catch {
        // The manual retry is available when the browser blocks session storage.
      }
    }
    try { dispatchEvent(new CustomEvent('moraplates:chunk-error')) } catch { /* ignore */ }
    throw new ChunkLoadError("Couldn't load this part of MoraPlates. Check your connection and try again.", { cause: error })
  }
}

export class ChunkBoundary extends Component {
  state = { error: null }

  static getDerivedStateFromError(error) {
    return { error }
  }

  render() {
    const { error } = this.state
    if (error && !(error instanceof ChunkLoadError)) throw error
    if (error) return (
      <div className="card empty">
        <p role="alert">{error.message}</p>
        <button type="button" className="btn sm" onClick={() => location.reload()}>Retry</button>
        {this.props.onCancel && <button type="button" className="btn ghost sm" onClick={this.props.onCancel}>Cancel</button>}
      </div>
    )
    return <Suspense fallback={this.props.fallback}>{this.props.children}</Suspense>
  }
}
