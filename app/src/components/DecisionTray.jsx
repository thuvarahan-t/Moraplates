import { useEffect, useMemo, useRef, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { Link } from './NavLinks'
import ContentPhoto from './ContentPhoto'
import CountUp from './CountUp'
import { useCanteenPins, PIN_LIMIT } from '../data/useCanteenPins'
import {
  clearHeadingThere,
  fetchHeadingThereCount,
  fetchMyHeadingThere,
  headingStillActive,
  setHeadingThere,
} from '../data/checkins'
import { fetchLatestPlateThumbsSince, fetchPlatesByCanteenSince, subscribeMealPlates, getMealPlatesRevision } from '../data/mealPlates'
import { canteenIsOpenAppearance, canteenSuper, superPercent, totalRatings } from '../lib/food'
import { closeLabel } from '../lib/canteenTiming'
import { headingHaptic, tapHaptic } from '../lib/feedback'
import { plural } from '../lib/format'
import { useFx } from '../lib/fx'
import { useAuth } from '../lib/auth'
import { clearHeadingPostNudge, markLunchEngagement, scheduleHeadingPostNudge } from '../lib/lunchStreak'
import { mealWindowStartedAt } from '../lib/mealWindow'
import { useSignInGate } from '../lib/useSignInGate'
import { friendly } from '../data/queries'
import { FlameIcon } from './icons'
import '../styles/decision-tray.css'

function mealEndClock(endMinute) {
  const h = Math.floor(endMinute / 60)
  const m = endMinute % 60
  return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''}${h >= 12 ? 'pm' : 'am'}`
}

export default function DecisionTray({
  meal,
  canteens,
  foods,
  hot,
  hotCanteen,
  now = Date.now(),
  onCounts,
}) {
  const { pins, loading: pinsLoading } = useCanteenPins(canteens)
  const { session } = useAuth()
  const uid = session?.user?.id
  const gate = useSignInGate()
  const { toast } = useFx()
  const since = mealWindowStartedAt(meal, now)
  const [revision, setRevision] = useState(getMealPlatesRevision)
  const [counts, setCounts] = useState(() => new Map())
  const [thumbs, setThumbs] = useState(() => new Map())
  const [countsReady, setCountsReady] = useState(false)
  const [headingId, setHeadingId] = useState(null)
  const [headingBusy, setHeadingBusy] = useState(null)
  const [headingCounts, setHeadingCounts] = useState(() => new Map())
  const prevCounts = useRef(new Map())
  const [pulseIds, setPulseIds] = useState(() => new Set())
  const pinIds = pins.length ? pins : []

  useEffect(() => subscribeMealPlates(setRevision), [])

  useEffect(() => {
    onCounts?.(counts)
  }, [counts, onCounts])

  useEffect(() => {
    if (!countsReady) return
    const rose = new Set()
    for (const [id, value] of counts) {
      const prev = prevCounts.current.get(id)
      if (prev != null && value > prev) rose.add(id)
    }
    prevCounts.current = new Map(counts)
    if (rose.size) {
      setPulseIds(rose)
      const t = setTimeout(() => setPulseIds(new Set()), 600)
      return () => clearTimeout(t)
    }
  }, [counts, countsReady])

  useEffect(() => {
    let live = true
    fetchMyHeadingThere().then(mine => {
      if (!live) return
      if (!headingStillActive(mine, now)) {
        setHeadingId(null)
        if (mine?.canteenId) clearHeadingPostNudge(uid, mine.canteenId)
        return
      }
      setHeadingId(mine.canteenId)
    }).catch(() => {})
    return () => { live = false }
  }, [uid, revision, now])

  const trayCanteens = useMemo(() => {
    const byId = Object.fromEntries(canteens.map(c => [c.id, c]))
    return pinIds.map(id => byId[id]).filter(Boolean)
  }, [canteens, pinIds])

  const foodsByCanteen = useMemo(() => {
    const map = new Map()
    for (const food of foods) {
      if (!map.has(food.canteenId)) map.set(food.canteenId, [])
      map.get(food.canteenId).push(food)
    }
    return map
  }, [foods])

  useEffect(() => {
    if (!since) return
    let live = true
    setCountsReady(false)
    Promise.all([
      fetchPlatesByCanteenSince(since),
      fetchLatestPlateThumbsSince(since, pinIds.length ? pinIds : canteens.slice(0, 5).map(c => c.id)),
    ]).then(([nextCounts, nextThumbs]) => {
      if (!live) return
      setCounts(nextCounts)
      setThumbs(nextThumbs)
      setCountsReady(true)
    }).catch(() => { if (live) setCountsReady(true) })
    return () => { live = false }
  }, [since, pinIds.join('|'), canteens, revision])

  const { openPins, closedPins } = useMemo(() => {
    const open = []
    const closed = []
    for (const c of trayCanteens) {
      if (canteenIsOpenAppearance(c, now)) open.push(c)
      else closed.push(c)
    }
    open.sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.name.localeCompare(b.name))
    return { openPins: open, closedPins: closed }
  }, [trayCanteens, counts, now])

  const showHot = hot && hotCanteen && !openPins.some(c => c.id === hot.canteenId)

  const topDish = canteen => {
    const menu = foodsByCanteen.get(canteen.id) ?? []
    const best = [...menu].sort((a, b) => superPercent(b) - superPercent(a) || totalRatings(b) - totalRatings(a))[0]
    if (best && totalRatings(best) > 0) return best.name
    return canteen.knownFor || null
  }

  const toggleHeading = async (e, canteen) => {
    e.preventDefault()
    e.stopPropagation()
    if (!gate('to say you’re heading there') || headingBusy) return
    setHeadingBusy(canteen.id)
    const previousId = headingId
    try {
      if (headingId === canteen.id) {
        await clearHeadingThere()
        setHeadingId(null)
        clearHeadingPostNudge(uid, canteen.id)
        setHeadingCounts(prev => {
          const next = new Map(prev)
          next.set(canteen.id, Math.max(0, (next.get(canteen.id) ?? 1) - 1))
          return next
        })
        tapHaptic()
        toast('Heading cleared')
      } else {
        const count = await setHeadingThere(canteen.id)
        headingHaptic()
        setHeadingId(canteen.id)
        setHeadingCounts(prev => {
          const next = new Map(prev)
          if (previousId && previousId !== canteen.id) {
            next.set(previousId, Math.max(0, (next.get(previousId) ?? 1) - 1))
          }
          next.set(canteen.id, count)
          return next
        })
        if (previousId && previousId !== canteen.id) clearHeadingPostNudge(uid, previousId)
        scheduleHeadingPostNudge(uid, canteen.id, canteen.name)
        markLunchEngagement(uid).catch(() => {})
        toast(`Heading to ${canteen.name}`)
      }
    } catch (err) {
      toast(friendly(err))
    } finally {
      setHeadingBusy(null)
    }
  }

  useEffect(() => {
    const ids = [...new Set([
      ...openPins.map(c => c.id),
      ...(headingId ? [headingId] : []),
    ])]
    if (!ids.length) return
    let live = true
    Promise.all(ids.map(id => fetchHeadingThereCount(id).then(n => [id, n])))
      .then(rows => {
        if (!live) return
        setHeadingCounts(prev => {
          const next = new Map(prev)
          for (const [id, n] of rows) next.set(id, n)
          return next
        })
      })
      .catch(() => {})
    return () => { live = false }
  }, [openPins.map(c => c.id).join('|'), headingId, revision])

  return (
    <section className="decision-tray rise" aria-label={`${meal.openLabel} decisions`}>
      <div className="decision-tray-head">
        <p className="decision-tray-kicker">until {mealEndClock(meal.end)}</p>
        {showHot && (
          <Link className="decision-hot" to={`/canteens/${hotCanteen.id}/foods/${hot.id}`}>
            <FlameIcon size={16} />
            <span>Hot: {hot.name}</span>
            <small>{superPercent(hot)}% Super</small>
          </Link>
        )}
      </div>

      {pinsLoading && !trayCanteens.length ? (
        <div className="decision-skeleton" aria-hidden="true">
          <div className="decision-card skeleton" /><div className="decision-card skeleton" />
        </div>
      ) : !trayCanteens.length ? (
        <div className="decision-empty card">
          <h3>Pin a lunch spot</h3>
          <p>Save up to {PIN_LIMIT} canteens so today’s open/closed call is one tap away.</p>
          <Link className="btn sm" to="/canteens">Browse canteens</Link>
        </div>
      ) : (
        <>
          <div className="decision-cards">
            {openPins.map(canteen => {
              const plateCount = counts.get(canteen.id) ?? 0
              const menu = foodsByCanteen.get(canteen.id) ?? []
              const superScore = canteenSuper(menu)
              const thumb = thumbs.get(canteen.id) || canteen.primaryPhoto?.url || canteen.photo
              const dish = topDish(canteen)
              const mine = headingId === canteen.id
              const headCount = headingCounts.get(canteen.id) ?? 0
              return (
                <div key={canteen.id} className="decision-card open">
                  <Link className="decision-card-main" to={`/canteens/${canteen.id}`}>
                    <div className="decision-card-media" style={{ '--cc': canteen.colour }}>
                      {thumb
                        ? <ContentPhoto className="decision-card-photo" src={thumb} alt="" loading="lazy" />
                        : <span className="decision-card-fallback" aria-hidden="true" />}
                    </div>
                    <div className="decision-card-body">
                      <div className="decision-card-top">
                        <b>{canteen.name}</b>
                        <span className="decision-dot y" aria-hidden="true" />
                      </div>
                      <small>{dish ? dish : closeLabel(canteen, now)}</small>
                      <div className="decision-card-metrics">
                        <span className={'decision-plates' + (plateCount ? ' has' : '') + (pulseIds.has(canteen.id) ? ' pulse' : '')}>
                          {plateCount ? <><CountUp to={plateCount} /> {plural(plateCount, 'plate')} this {meal.label}</> : `No photo this ${meal.label}`}
                        </span>
                        {superScore != null && <span>{superScore}% Super</span>}
                      </div>
                      {headCount > 0 && <span className="decision-heading-meta">{plural(headCount, 'person')} heading</span>}
                    </div>
                  </Link>
                  <button
                    type="button"
                    className={'btn sm decision-heading-btn' + (mine ? ' voted' : '')}
                    aria-pressed={mine}
                    disabled={headingBusy === canteen.id}
                    onClick={e => toggleHeading(e, canteen)}
                  >
                    {headingBusy === canteen.id
                      ? <LoaderCircle className="heading-busy-spinner" size={16} aria-hidden="true" />
                      : mine ? 'You’re heading' : 'Heading there'}
                  </button>
                </div>
              )
            })}
          </div>
          {closedPins.length > 0 && (
            <p className="decision-closed-line">
              Closed now:{' '}
              {closedPins.map((c, i) => {
                const mineClosed = headingId === c.id
                return (
                  <span key={c.id} className="decision-closed-item">
                    {i > 0 && ' · '}
                    <Link to={`/canteens/${c.id}`}>{c.name}</Link>
                    {mineClosed && (
                      <button
                        type="button"
                        className="decision-clear-heading"
                        disabled={headingBusy === c.id}
                        onClick={e => toggleHeading(e, c)}
                      >
                        {headingBusy === c.id
                          ? <LoaderCircle className="heading-busy-spinner" size={14} aria-hidden="true" />
                          : 'Clear heading'}
                      </button>
                    )}
                  </span>
                )
              })}
            </p>
          )}
        </>
      )}
      <p className="decision-tray-foot">
        <Link to="/canteens">Manage pins</Link>
      </p>
    </section>
  )
}
