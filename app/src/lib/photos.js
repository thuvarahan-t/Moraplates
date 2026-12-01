import { supabase, supabaseUrl } from './supabase'
import { decodePhoto, drawCrop, encodePhoto, isProcessed, photoSize } from './crop'

const supabasePhotoEndpoint = supabase ? `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/photo` : null
const workerPhotoEndpoint = '/api/photo'
const workerPhotos = import.meta.env.VITE_USE_WORKER_PHOTOS
const useWorkerPhotos = workerPhotos === '1' || (import.meta.env.PROD && workerPhotos !== '0')
const photoEndpoint = useWorkerPhotos ? workerPhotoEndpoint : supabasePhotoEndpoint

/** URL for a published photo whose visibility is checked before delivery. */
export const photoUrl = path => (path && supabasePhotoEndpoint ? `${photoEndpoint}?path=${encodeURIComponent(path)}` : null)

export function publishedPhotoPath(src) {
  if (!supabasePhotoEndpoint || typeof src !== 'string') return null
  const origin = globalThis.location?.origin
  try {
    const source = new URL(src, origin)
    const endpoint = source.origin + source.pathname
    if (endpoint !== origin + workerPhotoEndpoint && endpoint !== supabasePhotoEndpoint) return null
    const paths = source.searchParams.getAll('path')
    return paths.length === 1 ? paths[0] || null : null
  } catch {
    return null
  }
}

/** Shrinks any phone photo to at most `max` px on its long side as WebP/JPEG. Already-processed photos pass straight through. */
export async function compressImage(file, max = 1600) {
  if (isProcessed(file, max)) return file
  const img = await decodePhoto(file)
  const { width, height } = photoSize(img)
  const c = document.createElement('canvas')
  drawCrop(c, img, { x: 0, y: 0, width, height }, max)
  img.close?.()
  return encodePhoto(c)
}

// Must match the storage bucket's allowed types.
const EXTENSIONS = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' }

/** Uploads into the student's own folder (required by the storage policy). Returns the path. */
export async function uploadPhoto(userId, blob) {
  const type = EXTENSIONS[blob.type] ? blob.type : 'image/jpeg'
  const path = `${userId}/${crypto.randomUUID()}.${EXTENSIONS[type]}`
  const { error } = await supabase.storage.from('photos').upload(path, blob, { contentType: type, cacheControl: '0' })
  if (error) throw error
  return path
}
