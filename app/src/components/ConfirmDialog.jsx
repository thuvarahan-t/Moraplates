import { useEffect, useId, useRef } from 'react'
import { createRoot } from 'react-dom/client'

let confirmBusy = false

/** In-app confirm used instead of window.confirm. */
export default function ConfirmDialog({
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
}) {
  const dialog = useRef(null)
  const titleId = useId()
  const settled = useRef(false)

  useEffect(() => {
    const node = dialog.current
    if (!node) return
    if (!node.open) node.showModal()
    // Prefer Cancel so destructive confirms aren't one Enter away.
    node.querySelector('[data-cancel]')?.focus()
  }, [])

  function finish(ok) {
    if (settled.current) return
    settled.current = true
    dialog.current?.close()
    if (ok) onConfirm?.()
    else onCancel?.()
  }

  return (
    <dialog
      ref={dialog}
      className="confirm-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); finish(false) }}
      onClick={event => { if (event.target === dialog.current) finish(false) }}
    >
      <p id={titleId}>{message}</p>
      <div className="confirm-dialog-actions">
        <button type="button" className="btn sm ghost" data-cancel onClick={() => finish(false)}>{cancelLabel}</button>
        <button type="button" className="btn sm" data-confirm onClick={() => finish(true)}>{confirmLabel}</button>
      </div>
    </dialog>
  )
}

/** Promise API matching window.confirm — resolves true when the user confirms. */
export function askConfirm(message, options = {}) {
  return openConfirm(message, options)
}

function openConfirm(message, options = {}) {
  if (typeof document === 'undefined') return Promise.resolve(false)
  if (!options.confirmLabel) {
    if (import.meta.env.DEV) console.error('askConfirm requires confirmLabel')
    return Promise.resolve(false)
  }
  if (confirmBusy) return Promise.resolve(false)
  confirmBusy = true
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  return new Promise(resolve => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = value => {
      confirmBusy = false
      root.unmount()
      host.remove()
      try { opener?.focus({ preventScroll: true }) } catch { /* ignore */ }
      resolve(value)
    }
    root.render(
      <ConfirmDialog
        message={message}
        confirmLabel={options.confirmLabel}
        cancelLabel={options.cancelLabel}
        onConfirm={() => done(true)}
        onCancel={() => done(false)}
      />,
    )
  })
}

if (typeof window !== 'undefined') window.__askConfirm = openConfirm
