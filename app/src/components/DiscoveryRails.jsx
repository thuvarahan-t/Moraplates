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
  const since = meal ? mealWindowStartedAt(meal, now) : now - FORTY_FIVE
  const [revision, setRevision] = useState(getMealPlatesRevision)
  const [counts, setCounts] = useState(() => new Map())
  const [thumbs, setThumbs] = useState(() => new Map())
  const [ready, setReady] = useState(false)

  useEffect(() => subscribeMealPlates(setRevision), [])

  useEffect(() => {
    let live = true
    setReady(false)
    const ids = canteens.map(c => c.id)
    Promise.all([
      fetchPlatesByCanteenSince(since),
      fetchLatestPlateThumbsSince(Math.max(since, now - FORTY_FIVE), ids),
    ]).then(([c, t]) => {
      if (!live) return
      setCounts(c)
      setThumbs(t)
      setReady(true)
    }).catch(() => { if (live) setReady(true) })
    return () => { live = false }
  }, [since, now, canteens, revision])

  const rails = useMemo(() => {
    const recent = canteens
      .filter(c => (counts.get(c.id) ?? 0) > 0)
      .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))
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
      .filter(c => canteenIsOpenAppearance(c, now) && !(counts.get(c.id) > 0))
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
  }, [canteens, counts, now, variant, meal])

  if (!ready && variant === 'meal-phone') {
    return <div className="discovery-rails discovery-rails-slot" aria-hidden="true" />
  }
  if (!rails.length) return variant === 'meal-phone' ? null : null

  return (
    <div className={'discovery-rails' + (variant === 'meal-phone' ? ' discovery-rails-slot' : '')} aria-label="Canteen discovery">
      {rails.map(rail => (
        <section key={rail.id} className="discovery-rail">
          <h3>{rail.title}</h3>
          <div className="discovery-rail-track">
            {rail.items.map(c => (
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
                    : (counts.get(c.id) ?? 0)
                      ? `${counts.get(c.id)} this ${meal?.label || 'hour'}`
                      : 'Open now'}
                </small>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
