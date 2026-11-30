import { supabase, supabaseUrl } from './supabase'
import { decodePhoto, drawCrop, jpegBlob } from './crop'

const photoEndpoint = supabase ? `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/photo` : null

/** Supabase URL for a photo whose current visibility is checked on each request. */
export const photoUrl = path => (path && photoEndpoint ? `${photoEndpoint}?path=${encodeURIComponent(path)}` : null)

export function publishedPhotoPath(src) {
  if (!photoEndpoint || !src?.startsWith(`${photoEndpoint}?`)) return null
  return new URL(src).searchParams.get('path')
}

/** Shrinks a phone photo to at most `max` px on its long side, as JPEG, so uploads stay well under 5 MB. */
export async function compressImage(file, max = 1600, quality = 0.85) {
  const img=await decodePhoto(file)
  const c=document.createElement('canvas')
  drawCrop(c,img,{x:0,y:0,width:img.naturalWidth,height:img.naturalHeight},max)
  return jpegBlob(c,quality)
}

/** Uploads into the student's own folder (required by the storage policy). Returns the path. */
export async function uploadPhoto(userId, blob) {
  const path = `${userId}/${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '0' })
  if (error) throw error
  return path
}
