const COLOMBO_OFFSET = 330 * 60_000
export const COLOMBO_DAY_MS = 24 * 60 * 60_000
const VOTING_START = 8 * 60 * 60_000

export const startOfColomboDay = (now = Date.now()) => Math.floor((now + COLOMBO_OFFSET) / COLOMBO_DAY_MS) * COLOMBO_DAY_MS - COLOMBO_OFFSET

export function nextVoteWeek(now = Date.now()) {
  const day = startOfColomboDay(now - VOTING_START)
  const weekday = new Date(day + COLOMBO_OFFSET).getUTCDay()
  return day + VOTING_START + (7 - (weekday + 6) % 7) * COLOMBO_DAY_MS
}

export function canteenExpiry(canteens, now = Date.now()) {
  let expiry = nextVoteWeek(now)
  for (const canteen of canteens) {
    for (const value of [canteen.openUntil, canteen.closedUntil, canteen.closedTodayUntil]) {
      const deadline = Date.parse(value)
      if (deadline > now) expiry = Math.min(expiry, deadline)
    }
  }
  return expiry
}
