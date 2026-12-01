import { useCallback, useEffect, useRef, useState } from 'react'

const DRAFT_PREFIX = 'moraplates:post-draft:v1:'
const PHOTO_DB = 'moraplates-post-drafts'
const PHOTO_STORE = 'photos'

function readDraft(key) {
  if (!key) return null
  try {
    const draft = JSON.parse(localStorage.getItem(key))
    return typeof draft?.id === 'string' && draft.fields && typeof draft.fields === 'object' ? draft : null
  } catch {
    return null
  }
}

function restoreFields(defaults, saved) {
  const fields = { ...defaults }
  for (const [name, initial] of Object.entries(defaults)) {
    const value = saved?.[name]
    const valid = name === 'canteenId' || name === 'foodId'
      ? value === null || typeof value === 'string'
      : name === 'sideDishes'
        ? Array.isArray(value) && value.length <= 3 && value.every(dish => typeof dish === 'string' && dish.length <= 40)
        : typeof value === typeof initial
    if (valid) fields[name] = value
  }
  return fields
}

function openPhotoDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PHOTO_DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(PHOTO_STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Draft storage is busy.'))
  })
}

async function transactPhoto(mode, operation) {
  const db = await openPhotoDb()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(PHOTO_STORE, mode)
      const request = operation(transaction.objectStore(PHOTO_STORE))
      transaction.oncomplete = () => resolve(request.result ?? null)
      transaction.onabort = () => reject(transaction.error ?? request.error)
    })
  } finally {
    db.close()
  }
}

function photoKey(key, id) {
  return `${key}:${id}`
}

/** A new-post draft on this browser, scoped to the signed-in account. */
export function usePostDraft(owner, defaults) {
  const key = owner ? DRAFT_PREFIX + owner : null
  const [savedDraft] = useState(() => readDraft(key))
  const [fields, setFields] = useState(() => restoreFields(defaults, savedDraft?.fields))
  const currentFields = useRef(fields)
  const id = useRef(savedDraft?.id ?? null)
  const [hasDraft, setHasDraft] = useState(!!savedDraft)
  const [restoredPhoto, setRestoredPhoto] = useState(savedDraft ? undefined : null)
  const [fieldWarning, setFieldWarning] = useState('')
  const [photoWarning, setPhotoWarning] = useState('')

  useEffect(() => {
    if (!savedDraft) return
    let active = true
    transactPhoto('readonly', store => store.get(photoKey(key, savedDraft.id))).then(photo => {
      if (active) setRestoredPhoto(photo?.photo instanceof Blob && photo.original instanceof Blob ? photo : null)
    }).catch(() => {
      if (!active) return
      setPhotoWarning("Couldn't restore the draft photo on this device.")
      setRestoredPhoto(null)
    })
    return () => { active = false }
  }, [key, savedDraft])

  // Save the small form fields as they change so backgrounding has no pending timer or photo work.
  const saveFields = useCallback(next => {
    if (!key) return
    id.current ??= crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
    setHasDraft(true)
    try {
      localStorage.setItem(key, JSON.stringify({ id: id.current, fields: next }))
      setFieldWarning('')
    } catch {
      setFieldWarning("Couldn't save your draft on this device.")
    }
  }, [key])

  const updateFields = useCallback(patch => {
    const next = { ...currentFields.current, ...patch }
    currentFields.current = next
    setFields(next)
    saveFields(next)
  }, [saveFields])

  // The original and edited image are only written when the photo changes.
  const savePhoto = useCallback(async selection => {
    if (!key) return
    saveFields(currentFields.current)
    const entry = photoKey(key, id.current)
    try {
      await transactPhoto('readwrite', store => selection ? store.put(selection, entry) : store.delete(entry))
      setPhotoWarning('')
    } catch {
      setPhotoWarning("Couldn't save the draft photo on this device.")
    }
  }, [key, saveFields])

  const clearDraft = () => {
    if (!key || !id.current) return
    const entry = photoKey(key, id.current)
    try {
      if (readDraft(key)?.id === id.current) localStorage.removeItem(key)
    } catch {
      // The photo record is still safe to delete if browser storage is unavailable.
    }
    id.current = null
    void transactPhoto('readwrite', store => store.delete(entry)).catch(() => {})
  }

  return { fields, updateFields, hasDraft, restoredPhoto, savePhoto, clearDraft, warning: fieldWarning || photoWarning }
}
