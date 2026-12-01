/** English ordinal suffix that handles 11/12/13. */
export function ordinal(n) {
  const value = Math.max(0, Math.floor(Number(n) || 0))
  const mod100 = value % 100
  if (mod100 >= 11 && mod100 <= 13) return `${value}th`
  switch (value % 10) {
    case 1: return `${value}st`
    case 2: return `${value}nd`
    case 3: return `${value}rd`
    default: return `${value}th`
  }
}
