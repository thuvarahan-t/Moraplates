import { useEffect, useMemo, useState } from 'react'
import { Link } from './NavLinks'
import ContentPhoto from './ContentPhoto'
import { fetchLatestPlateThumbsSince, fetchPlatesByCanteenSince, getMealPlatesRevision, subscribeMealPlates } from '../data/mealPlates'
import { canteenIsOpenAppearance } from '../lib/food'
import { minutesUntilClose } from '../lib/canteenTiming'
import { mealWindowStartedAt } from '../lib/mealWindow'
import '../styles/discovery-rails.css'

const FORTY_FIVE = 45 * 60_000

export default function DiscoveryRails({ meal, canteens, now = Date.now(), variant = 'full' }) {
  const mealSince = meal ? mealWindowStartedAt(meal, now) : null
  const recentSince = now - FORTY_FIVE
  const [revision, setRevision] = useState(getMealPlatesRevision)
  const [mealCounts, setMealCounts] = useState(() => new Map())
  const [recentCounts, setRecentCounts] = useState(() => new Map())
  const [thumbs, setThumbs] = useState(() => new Map())
  const [ready, setReady] = useState(false)

  useEffect(() => subscribeMealPlates(setRevision), [])

  useEffect(() => {
    let live = true
    setReady(false)
    const ids = canteens.map(c => c.id)
    Promise.all([
      mealSince ? fetchPlatesByCanteenSince(mealSince) : Promise.resolve(new Map()),
      fetchPlatesByCanteenSince(recentSince),
      fetchLatestPlateThumbsSince(recentSince, ids),
    ]).then(([mealMap, recentMap, nextThumbs]) => {
      if (!live) return
      setMealCounts(mealMap)
      setRecentCounts(recentMap)
      setThumbs(nextThumbs)
      setReady(true)
    }).catch(() => { if (live) setReady(true) })
    return () => { live = false }
  }, [mealSince, recentSince, canteens, revision])

  const rails = useMemo(() => {
    const recent = canteens
      .filter(c => (recentCounts.get(c.id) ?? 0) > 0)
      .sort((a, b) => (recentCounts.get(b.id) ?? 0) - (recentCounts.get(a.id) ?? 0))
      .slice(0, 8)

    const closing = canteens
      .filter(c => {
        if (!canteenIsOpenAppearance(c, now)) return false
        const mins = minutesUntilClose(c, now)
        return mins != null && mins > 0 && mins <= 30
      })
      .sort((a, b) => (minutesUntilClose(a, now) ?? 99) - (minutesUntilClose(b, now) ?? 99))
      .slice(0, 8)

    const quiet = canteens
      .filter(c => canteenIsOpenAppearance(c, now) && !(mealCounts.get(c.id) > 0))
      .slice(0, 8)

    if (variant === 'meal-phone') {
      if (closing.length) return [{ id: 'closing', title: 'Closes within 30 min', items: closing }]
      if (recent.length) return [{ id: 'recent', title: 'Photographed in last 45 min', items: recent }]
      return []
    }

    return [
      { id: 'recent', title: 'Photographed in last 45 min', items: recent },
      { id: 'closing', title: 'Closes within 30 min', items: closing },
      { id: 'quiet', title: `No photo this ${meal?.label || 'meal'}`, items: quiet },
    ].filter(rail => rail.items.length)
  }, [canteens, mealCounts, recentCounts, now, variant, meal])

  if (!ready && variant === 'meal-phone') {
    return <div className="discovery-rails discovery-rails-slot" aria-hidden="true" />
  }
  if (!rails.length) return null

  return (
    <div className={'discovery-rails' + (variant === 'meal-phone' ? ' discovery-rails-slot' : '')} aria-label="Canteen discovery">
      {rails.map(rail => (
        <section key={rail.id} className="discovery-rail">
          <h3>{rail.title}</h3>
          <div className="discovery-rail-track">
            {rail.items.map(c => {
              const count = rail.id === 'recent'
                ? (recentCounts.get(c.id) ?? 0)
                : (mealCounts.get(c.id) ?? 0)
              return (
                <Link key={c.id} className="discovery-rail-card" to={`/canteens/${c.id}`}>
                  <div className="discovery-rail-media" style={{ '--cc': c.colour }}>
                    {(thumbs.get(c.id) || c.primaryPhoto?.url || c.photo)
                      ? <ContentPhoto src={thumbs.get(c.id) || c.primaryPhoto?.url || c.photo} alt="" loading="lazy" />
                      : <span aria-hidden="true" />}
                  </div>
                  <b>{c.name}</b>
                  <small>
                    {rail.id === 'quiet'
                      ? 'Open now'
                      : rail.id === 'recent'
                        ? (count ? `${count} in 45 min` : 'Open now')
                        : (count ? `${count} this ${meal?.label || 'hour'}` : 'Open now')}
                  </small>
                </Link>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
