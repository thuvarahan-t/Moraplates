/** Centered cover crop, with normalized pan (0..1) and zoom >= 1. */
export function cropRect(width,height,aspect,zoom=1,x=.5,y=.5) {
  if (!(width>0 && height>0 && aspect>0)) throw new Error('Invalid photo size')
  const z=Math.max(1,Math.min(3,zoom))
  const w=Math.min(width,height*aspect)/z, h=w/aspect
  const clamp=v=>Math.max(0,Math.min(1,v))
  return { x:(width-w)*clamp(x), y:(height-h)*clamp(y), width:w, height:h }
}

// Phones send whatever their camera saves: Samsung and other Android phones can shoot HEIF (.heic), 50–200 MP
// JPEGs (motion photos add a video on top), and some pickers hand over files with an empty or generic MIME type.
// So the file's own bytes decide what it is, not `file.type`.
const MAX_BYTES = 100*1024*1024
const HEIF_BRANDS = new Set(['heic','heix','hevc','hevx','heim','heis','hevm','hevs','mif1','msf1','mif2'])
const ascii = (b,from,to) => String.fromCharCode(...b.subarray(from,to))

/**
 * What a photo really is, from its first bytes (plus name/type as a fallback): 'heif', 'image' (anything the
 * browser itself might decode: JPEG, PNG, GIF, WebP, AVIF, BMP…) or null when it is clearly not a photo.
 */
export function photoKind(bytes, name='', type='') {
  const b=bytes
  if (b.length>=12 && ascii(b,4,8)==='ftyp') {
    const brands=[]
    for (let i=8;i+4<=Math.min(b.length,64);i+=4) brands.push(ascii(b,i,i+4))
    if (brands.some(x=>x==='avif'||x==='avis')) return 'image'
    if (brands.some(x=>HEIF_BRANDS.has(x))) return 'heif'
  }
  if (b[0]===0xff && b[1]===0xd8 && b[2]===0xff) return 'image'
  if (b[0]===0x89 && ascii(b,1,4)==='PNG') return 'image'
  if (ascii(b,0,4)==='GIF8' || ascii(b,0,2)==='BM') return 'image'
  if (ascii(b,0,4)==='RIFF' && ascii(b,8,12)==='WEBP') return 'image'
  const t=(type||'').toLowerCase(), n=(name||'').toLowerCase()
  if (/^image\/hei[cf]/.test(t) || /\.hei[cf]$/.test(n)) return 'heif'
  if (t.startsWith('image/') || /\.(jpe?g|jfif|png|gif|webp|avif|bmp)$/.test(n)) return 'image'
  return null
}

const width = img => img.naturalWidth || img.width
const height = img => img.naturalHeight || img.height

/** Plain <img> decoding: applies EXIF rotation everywhere. Uses load events because `decode()` rejects big photos on some Android builds. */
function loadImage(file) {
  const url=URL.createObjectURL(file)
  return new Promise((resolve,reject)=>{
    const img=new Image()
    img.decoding='async'
    img.onload=()=>width(img)&&height(img) ? resolve(img) : reject(new Error('empty'))
    img.onerror=()=>reject(new Error('decode'))
    img.src=url
  }).finally(()=>URL.revokeObjectURL(url))
}

async function nativeDecode(file) {
  try { return await loadImage(file) }
  catch (first) {
    if (typeof createImageBitmap!=='function') throw first
    const bmp=await createImageBitmap(file,{ imageOrientation:'from-image' })
    if (!bmp.width || !bmp.height) throw first
    return bmp
  }
}

/** Chrome and Samsung Internet can't open HEIF, so it is converted in the browser (loaded only when needed). */
const DECODE_MAX_EDGE = 2400

async function heifDecode(file) {
  const { heicTo }=await import('heic-to')
  return heicTo({ blob:file, type:'bitmap' })
}

async function cappedBitmap(source) {
  const w = width(source)
  const h = height(source)
  if (!w || !h || Math.max(w, h) <= DECODE_MAX_EDGE) return source
  if (typeof createImageBitmap !== 'function') return source
  const scale = DECODE_MAX_EDGE / Math.max(w, h)
  return createImageBitmap(source, {
    resizeWidth: Math.max(1, Math.round(w * scale)),
    resizeHeight: Math.max(1, Math.round(h * scale)),
    resizeQuality: 'high',
  })
}

/** Opens any photo a phone produces. Returns something `drawImage` accepts (an <img> or ImageBitmap). */
export async function decodePhoto(file) {
  if (!file || !(file.size>0)) throw new Error('Choose a photo file.')
  if (file.size>MAX_BYTES) throw new Error('Choose a photo smaller than 100 MB.')
  const head=new Uint8Array(await file.slice(0,64).arrayBuffer())
  const kind=photoKind(head,file.name,file.type)
  if (!kind) throw new Error('Choose a photo file. JPG, PNG, WebP and HEIC are supported.')
  try {
    // Safari opens HEIF itself; elsewhere the native attempt fails fast and the converter takes over.
    const decoded = kind==='heif' ? await nativeDecode(file).catch(()=>heifDecode(file)) : await nativeDecode(file)
    return await cappedBitmap(decoded)
  } catch {
    throw new Error("This photo couldn't be opened. Try a JPG, PNG, WebP or HEIC photo.")
  }
}

export const PHOTO_ACCEPT = 'image/*,.heic,.heif,image/heic,image/heif'

export function drawCrop(canvas,img,rect,max=1600) {
  const scale=Math.min(1,max/Math.max(rect.width,rect.height))
  canvas.width=Math.max(1,Math.round(rect.width*scale))
  canvas.height=Math.max(1,Math.round(rect.height*scale))
  const ctx=canvas.getContext('2d')
  if (!ctx) throw new Error('Photo processing is unavailable.')
  ctx.fillStyle='#fff'; ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.imageSmoothingQuality='high'
  ctx.drawImage(img,rect.x,rect.y,rect.width,rect.height,0,0,canvas.width,canvas.height)
}
export const photoSize = img => ({ width:width(img), height:height(img) })

const toBlob = (canvas,type,quality) => new Promise(resolve=>canvas.toBlob(resolve,type,quality))
const TARGET_BYTES = 900*1024
// Long side of each file this module produced, so an already-processed photo is never encoded twice.
const processed = new WeakMap()

// Safari "encodes" WebP as PNG, which is huge, so probe once with a tiny canvas instead of trusting the call.
let webpProbe=null
function webpType() {
  webpProbe ??= (async()=>{
    const c=document.createElement('canvas'); c.width=c.height=2
    const blob=await toBlob(c,'image/webp',.8).catch(()=>null)
    return blob?.type==='image/webp' ? 'image/webp' : 'image/jpeg'
  })()
  return webpProbe
}

/**
 * Encodes a finished canvas for upload: WebP (about a third smaller than JPEG at the same look) where the
 * browser can write it, JPEG otherwise (Safari). Quality steps down only for unusually detailed photos.
 */
export async function encodePhoto(canvas) {
  const type=await webpType()
  let blob=null
  for (const quality of [.8,.7,.6]) {
    blob=await toBlob(canvas,type,type==='image/webp'?quality:quality+.04)
    if (blob && blob.size<=TARGET_BYTES) break
  }
  if (blob && blob.type!==type) blob=await toBlob(canvas,'image/jpeg',.82) // encoder silently swapped formats
  if (!blob) throw new Error("Couldn't process the photo.")
  const file=new File([blob],blob.type==='image/webp'?'photo.webp':'photo.jpg',{ type:blob.type })
  processed.set(file,Math.max(canvas.width,canvas.height))
  return file
}

/** True when `file` came from `encodePhoto` and is no bigger than `max` px on its long side. */
export const isProcessed = (file,max) => processed.has(file) && processed.get(file)<=max
