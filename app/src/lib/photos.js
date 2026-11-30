import { supabase, supabaseUrl } from './supabase'
import { decodePhoto, drawCrop, encodePhoto, isProcessed, photoSize } from './crop'

const photoEndpoint = supabase ? `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/photo` : null

/** Supabase URL for a photo whose current visibility is checked on each request. */
export const photoUrl = path => (path && photoEndpoint ? `${photoEndpoint}?path=${encodeURIComponent(path)}` : null)

export function publishedPhotoPath(src) {
  if (!photoEndpoint || !src?.startsWith(`${photoEndpoint}?`)) return null
  return new URL(src).searchParams.get('path')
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
