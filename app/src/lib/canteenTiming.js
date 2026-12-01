import { canteenIsOpenAppearance, canteenStatusLabel, isReportedClosed, isReportedOpen } from './food'

const COLOMBO_OFFSET = 330 * 60_000

function scheduleCloseMs(canteen, now = Date.now()) {
  const local = new Date(now + COLOMBO_OFFSET)
  const dayStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - COLOMBO_OFFSET
  return dayStart + Math.round(canteen.closesAt * 60) * 60_000
}

/** Minutes until the canteen appears closed, or null when already closed. */
export function minutesUntilClose(canteen, now = Date.now()) {
  if (!canteenIsOpenAppearance(canteen, now)) return null
  let deadline = scheduleCloseMs(canteen, now)
  if (isReportedOpen(canteen, now) && canteen.openUntil) {
    const reported = Date.parse(canteen.openUntil)
    if (Number.isFinite(reported)) deadline = Math.max(deadline, reported)
  }
  if (isReportedClosed(canteen, now)) return null
  const mins = Math.max(0, Math.round((deadline - now) / 60_000))
  return mins
}

export function closeLabel(canteen, now = Date.now()) {
  const status = canteenStatusLabel(canteen, now)
  if (!canteenIsOpenAppearance(canteen, now)) return status
  const mins = minutesUntilClose(canteen, now)
  if (mins == null) return status
  if (mins <= 0) return 'Closing now'
  if (mins < 60) return `Closes in ${mins} min`
  const hours = Math.floor(mins / 60)
  const rem = mins % 60
  return rem ? `Closes in ${hours}h ${rem}m` : `Closes in ${hours}h`
}
