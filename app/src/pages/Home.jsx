import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useOutletContext } from 'react-router'
import { Link } from '../components/NavLinks'
import DecisionTray from '../components/DecisionTray'
import DiscoveryRails from '../components/DiscoveryRails'
import FeedSection from '../components/FeedSection'
import HomeBanner from '../components/HomeBanner'
import Loader from '../components/Loader'
import MondayVoteLine from '../components/MondayVoteLine'
import People from '../components/People'
import PeoplePeek from '../components/PeoplePeek'
import { ChevronIcon, FlameIcon } from '../components/icons'
import { useHomeData } from '../data/useHomeData'
import { useCanteenPins } from '../data/useCanteenPins'
import { fetchMyVote } from '../data/queries'
import { MY_VOTE_KEY } from '../data/readKeys'
import { useQuery } from '../data/useQuery'
import { useAuth } from '../lib/auth'
import { superPercent, totalRatings } from '../lib/food'
import { plural } from '../lib/format'
import { useFx } from '../lib/fx'
import { currentMealWindow } from '../lib/mealWindow'
import { maybeSendMealReminder } from '../lib/mealReminders'
import {
  clearHeadingPostNudge,
  hydrateLunchStreak,
  peekHeadingPostNudge,
  readLunchStreakLocal,
} from '../lib/lunchStreak'
import { usePost } from '../lib/post'
import { supabase } from '../lib/supabase'
import '../styles/decision-tray.css'
import '../styles/feed-live.css'

const colomboHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', hour: 'numeric', hourCycle: 'h23' })

function useIsPhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 760px)')
    const sync = () => setPhone(mq.matches)
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])
  return phone
}

export default function Home() {
  const { data, loading, error } = useHomeData()
  const firstName = useOutletContext()
  const { canteens, foods, platesToday } = data
  const { toast } = useFx()
  const { openPost, postOpen } = usePost()
  const phone = useIsPhone()
  const [now, setNow] = useState(Date.now())
  const [highlightIds, setHighlightIds] = useState(null)
  const [mealCounts, setMealCounts] = useState(() => new Map())
  const [streak, setStreak] = useState(0)
  const [nudge, setNudge] = useState(null)
  const highlightTimer = useRef(null)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  const meal = currentMealWindow(now)
  const { pins, loading: pinsLoading } = useCanteenPins(canteens)
  const hour = Number(colomboHour.format(now))
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const catalogPending = !!supabase && loading && !canteens.length && !error

  const { session } = useAuth()
  const uid = session?.user?.id
  const voteQuery = useQuery(MY_VOTE_KEY, fetchMyVote, {
    enabled: !!supabase && !!uid,
    expiresAt: row => row?.expiresAt,
  })
  const vote = voteQuery.data
  const voteReady = !uid || !voteQuery.loading

  const hot = [...foods].sort((a, b) => totalRatings(b) - totalRatings(a))[0]
  const hotCanteen = hot && totalRatings(hot) > 0 && canteens.find(c => c.id === hot.canteenId)

  const pinCanteens = useMemo(
    () => pins.map(id => canteens.find(c => c.id === id)).filter(Boolean),
    [pins, canteens],
  )

  const quietPinNames = useMemo(() => {
    if (!meal) return []
    return pinCanteens
      .filter(c => (mealCounts.get(c.id) ?? 0) === 0)
      .map(c => c.name)
      .slice(0, 3)
  }, [meal, pinCanteens, mealCounts])

  useEffect(() => {
    if (!uid) { setStreak(0); return }
    setStreak(readLunchStreakLocal(uid))
    hydrateLunchStreak(uid).then(setStreak).catch(() => {})
  }, [uid, now])

  useEffect(() => {
    if (!canteens.length) return
    maybeSendMealReminder({
      userId: uid ?? null,
      canteens,
      pinIds: pins,
      voteCanteenId: vote?.canteenId ?? null,
      pinsReady: !pinsLoading,
      voteReady,
      now,
    })
  }, [canteens, pins, pinsLoading, vote?.canteenId, voteReady, meal?.id, uid, now])

  useEffect(() => {
    if (!uid || postOpen) {
      if (!uid) setNudge(null)
      return
    }
    setNudge(peekHeadingPostNudge(uid, now))
  }, [uid, now, postOpen])

  const onCounts = useCallback(map => setMealCounts(new Map(map)), [])

  const handleRefreshComplete = (beforeIds, afterPosts, meta = {}) => {
    if (!beforeIds || !afterPosts) return
    if (meta.ok === false) {
      toast("Couldn't refresh plates", { tone: 'error' })
      return
    }
    const fresh = afterPosts.filter(p => !beforeIds.has(p.id))
    if (!fresh.length) {
      if (beforeIds.size > 0) toast('No new plates')
      return
    }
    const newest = Math.max(...fresh.map(p => p.createdAt || Date.now()))
    const time = new Date(newest).toLocaleTimeString('en-GB', {
      timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    toast(`${fresh.length} new plate${fresh.length === 1 ? '' : 's'} since ${time}`)
    clearTimeout(highlightTimer.current)
    setHighlightIds(new Set(fresh.map(p => p.id)))
    highlightTimer.current = setTimeout(() => setHighlightIds(null), 3500)
  }

  return (
    <section className={'view' + (meal ? ' meal-home' : '')} id="v-home">
      <div className="band"><div className="wrap">
        <div className="today">
          {meal ? (
            <div className="meal-home-title">
              <h1 className="meal-kicker">
                {meal.openLabel}
                {streak > 0 && uid && (
                  <span className="lunch-streak-ring" title={`${streak}-day weekday lunch streak`} aria-label={`${streak}-day weekday lunch streak`}>
                    {streak}
                  </span>
                )}
              </h1>
              {firstName && <p className="meal-greet">{greeting}, {firstName}</p>}
            </div>
          ) : (
            <h1>
              {firstName ? `${greeting}, ${firstName}` : "What's on your plate today?"}
              {streak > 0 && uid && (
                <span className="lunch-streak-ring" title={`${streak}-day weekday lunch streak`} aria-label={`${streak}-day weekday lunch streak`}>
                  {streak}
                </span>
              )}
            </h1>
          )}
          {!meal && hot && hotCanteen && (
            <Link className="hotbar" to={`/canteens/${hotCanteen.id}/foods/${hot.id}`}>
              <span className="hi"><FlameIcon /></span>
              <span className="hbt">
                <small>Today's hot plate</small>
                <b>{hot.name} · {hotCanteen.name}</b>
                <span>{platesToday !== undefined && `${plural(platesToday, 'post')} today · `}{superPercent(hot)}% say Super</span>
              </span>
              <ChevronIcon />
            </Link>
          )}
        </div>

        {nudge && (
          <div className="heading-nudge-banner rise">
            <p>Post the plate at {nudge.canteenName}?</p>
            <div className="heading-nudge-actions">
              <button
                type="button"
                className="btn sm"
                onClick={() => {
                  clearHeadingPostNudge(uid, nudge.canteenId)
                  openPost(nudge.canteenId)
                  setNudge(null)
                }}
              >Post</button>
              <button
                type="button"
                className="btn sm ghost"
                onClick={() => {
                  clearHeadingPostNudge(uid, nudge.canteenId)
                  setNudge(null)
                }}
              >Dismiss</button>
            </div>
          </div>
        )}

        <MondayVoteLine canteens={canteens} myVoteId={vote?.canteenId ?? null} meal={meal} now={now} />
        {catalogPending && <Loader label="Loading canteens" />}
        {error && !canteens.length && (
          <div className="card empty rise">
            <h3>Couldn't load the campus menu</h3>
            <p>Check your connection, then refresh the page.</p>
          </div>
        )}
        {meal && (
          <DecisionTray
            meal={meal}
            canteens={canteens}
            foods={foods}
            hot={hot}
            hotCanteen={hotCanteen}
            now={now}
            onCounts={onCounts}
          />
        )}
        {meal && canteens.length > 0 && (
          <DiscoveryRails
            meal={meal}
            canteens={canteens}
            now={now}
            variant={phone ? 'meal-phone' : 'full'}
          />
        )}
        {!meal && (
          <>
            <PeoplePeek />
          </>
        )}
        <div className="social-layout">
          <div>
            <HomeBanner canteens={canteens} />
            <FeedSection
              canteens={canteens}
              meal={meal}
              pinCanteens={pinCanteens}
              quietPinNames={quietPinNames}
              highlightIds={highlightIds}
              onRefreshComplete={handleRefreshComplete}
            />
          </div>
          <aside className="social-aside"><People compact /></aside>
        </div>
      </div></div>
    </section>
  )
}
