import { useCallback, useEffect, useState } from 'react'
import { loadChunk } from './lazyChunk'

/**
 * A picked photo for a form. Choosing a file selects it straight away (as taken, centre-cropped only when the
 * form needs a fixed shape); the editor opens only from the ✏️ button. The original file is kept so every
 * edit starts from full quality, and the last edit state is kept so reopening carries on from it.
 */
export function usePhotoPick({ fixedAspect, max = 1600, onSelectionChange } = {}) {
  const [selection, setSelection] = useState(null)
  const { original = null, edit = null, photo = null } = selection ?? {}
  const [preview, setPreview] = useState(null)
  const [editing, setEditing] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!photo) return
    const url = URL.createObjectURL(photo)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])

  const pick = useCallback(async file => {
    if (!file) return
    setError(''); setProcessing(true); setEditing(false)
    try {
      const { exportPhoto } = await loadChunk(() => import('./photoEdit'))
      const ready = await exportPhoto(file, { fixedAspect, max })
      const next = { original: file, edit: null, photo: ready }
      await onSelectionChange?.(next)
      setSelection(next)
    } catch (e) {
      setError(e.message)
    } finally {
      setProcessing(false)
    }
  }, [fixedAspect, max, onSelectionChange])

  return {
    photo, preview, original, edit, editing, processing, error, pick,
    restore: setSelection,
    reset: () => {
      setSelection(null)
      setPreview(null)
      setEditing(false)
      setError('')
      void onSelectionChange?.(null)
    },
    openEditor: () => setEditing(true),
    closeEditor: () => setEditing(false),
    finishEdit: async (file, state) => {
      if (onSelectionChange) setProcessing(true)
      const next = { original, edit: state, photo: file }
      try {
        await onSelectionChange?.(next)
        setSelection(next)
        setEditing(false)
      } finally {
        if (onSelectionChange) setProcessing(false)
      }
    },
  }
}
