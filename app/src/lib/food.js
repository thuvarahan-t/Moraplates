// Rating and canteen maths, ported from index.html (tot, pc, sup, cSup, isOpen, hr, rtOf).

export const DEFAULT_CANTEEN_HOURS = { opensAt: 6, closesAt: 21 }
export const HOME_CANTEEN_PHOTO_LIMIT = 5
/** Hard cap for the home banner carousel (top venues get more photos). */
export const HOME_BANNER_SLIDE_LIMIT = 12
export const HOME_BANNER_TOP_CANTEENS = 5
export const HOME_BANNER_TOP_PHOTOS = 2
/** Minimum ratings before a dish appears on Top this week. */
export const TOP_DISH_MIN_RATINGS = 1

export const totalRatings = f => f.superCount + f.okayCount + f.avoidCount
export const percent = (f, key) => (totalRatings(f) ? Math.round((f[key] / totalRatings(f)) * 100) : 0)
export const superPercent = f => percent(f, 'superCount')
export const superPercentText = f => (totalRatings(f) ? `${superPercent(f)}% Super` : 'No ratings yet')

export const byVotes = (a, b) => b.votes - a.votes

/** % Super across all of a canteen's foods, or null when nothing has been rated. */
export function canteenSuper(foods) {
  const t = foods.reduce((n, f) => n + totalRatings(f), 0)
  return t ? Math.round((foods.reduce((n, f) => n + f.superCount, 0) / t) * 100) : null
}

export const isReportedClosed = (c, now = Date.now()) => !!c.closedUntil && Date.parse(c.closedUntil) > now
export const isReportedOpen = (c, now = Date.now()) => !!c.openUntil && Date.parse(c.openUntil) > now
export const isOpen = (c, now = Date.now()) => {
  if (isReportedClosed(c, now)) return false
  if (isReportedOpen(c, now)) return true
  const local = new Date(now + 330 * 60_000)
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes()
  return minute >= Math.round(c.opensAt * 60) && minute < Math.round(c.closesAt * 60)
}
export function hourLabel(hour) {
  const minutes = Math.round(hour * 60) % 1440
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''}${h >= 12 ? 'pm' : 'am'}`
}

export function canteenStatusLabel(canteen, now = Date.now()) {
  if (isReportedClosed(canteen, now)) return Date.parse(canteen.closedTodayUntil) > now ? 'Closed today' : 'Closed now'
  if (isReportedOpen(canteen, now)) return 'Opened'
  return isOpen(canteen, now) ? 'Open now' : 'Closed'
}

const reportTime = new Intl.DateTimeFormat('en-LK', {
  timeZone: 'Asia/Colombo', dateStyle: 'medium', timeStyle: 'short', hour12: true,
})

/** True when the stored community report still explains the live status label. */
export function isLastReportActive(canteen, now = Date.now()) {
  if (!canteen?.lastReportedAt || !canteen.lastReportedStatus) return false
  if (!Number.isFinite(Date.parse(canteen.lastReportedAt))) return false
  if (canteen.lastReportedStatus === 'closed') return isReportedClosed(canteen, now)
  if (canteen.lastReportedStatus === 'open') return isReportedOpen(canteen, now)
  return false
}

export function lastReportLabel(canteen, now = Date.now()) {
  if (!isLastReportActive(canteen, now)) return null
  const timestamp = Date.parse(canteen.lastReportedAt)
  return `Last reported ${canteen.lastReportedStatus} on ${reportTime.format(timestamp)} (Colombo time)`
}

/** Open/closed CSS class aligned with the status label (not schedule alone). */
export function canteenIsOpenAppearance(canteen, now = Date.now()) {
  const label = canteenStatusLabel(canteen, now)
  return label === 'Open now' || label === 'Opened'
}

export function withPrimaryPhoto(canteen, photos) {
  const primary = canteen.primaryPhoto
  if (!primary) return photos
  return [photos.find(photo => photo.id === primary.id) ?? primary, ...photos.filter(photo => photo.id !== primary.id)]
}

/** Each canteen's gallery is already ordered newest first by the home query. */
export function homeCanteenSlides(canteens, photos = []) {
  const galleries = new Map()
  for (const photo of photos) {
    if (!photo.url) continue
    if (!galleries.has(photo.canteenId)) galleries.set(photo.canteenId, [])
    const gallery = galleries.get(photo.canteenId)
    if (gallery.length < HOME_CANTEEN_PHOTO_LIMIT) gallery.push(photo)
  }

  const ranked = [...canteens].sort(byVotes)
  const slides = ranked.flatMap((canteen, index) => {
    let recent = galleries.get(canteen.id) ?? []
    if (canteen.primaryPhoto) recent = withPrimaryPhoto(canteen, recent)
    recent = recent.slice(0, HOME_CANTEEN_PHOTO_LIMIT)
    if (!recent.length && canteen.photo) recent = [{ id: canteen.id, url: canteen.photo }]
    const photoLimit = index < HOME_BANNER_TOP_CANTEENS ? HOME_BANNER_TOP_PHOTOS : 1
    return recent.slice(0, photoLimit).map(photo => ({ canteen, photo }))
  })
  return slides.slice(0, HOME_BANNER_SLIDE_LIMIT)
}

/** Rating chip for a food: [css class, label]. No ratings yet -> neutral chip. */
export function ratingChip(f) {
  if (!totalRatings(f)) return ['', 'No ratings yet']
  const s = superPercent(f)
  return [s >= 70 ? 'sup' : s >= 50 ? 'ok' : 'av2', s + '% Super']
}
