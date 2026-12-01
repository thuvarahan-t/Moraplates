import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { applyVote } from '../lib/vote'
import { Link } from '../components/NavLinks'
import CanteenThumb, { firstPhotoByCanteen } from '../components/CanteenThumb'
import { CheckIcon, CrownIcon, TrophyIcon } from '../components/icons'
import { useAuth } from '../lib/auth'
import Avatar from '../components/Avatar'
import Loader from '../components/Loader'
import VotesChart from '../components/VotesChart'
import { plural } from '../lib/format'
import { TOP_DISH_MIN_RATINGS, byVotes, ratingChip, superPercent, totalRatings } from '../lib/food'
import { centreOf, useFx } from '../lib/fx'
import { usePost } from '../lib/post'
import { useSignInGate } from '../lib/useSignInGate'
import { useQuery } from '../data/useQuery'
import { castVote, fetchCanteenGallery, fetchMyVote, fetchTopFoodies, friendly, removeVote } from '../data/queries'
import { voteHaptic } from '../lib/feedback'
import { markLunchEngagement } from '../lib/lunchStreak'
import { CANTEEN_GALLERY_KEY, MY_VOTE_KEY, VOTE_READS } from '../data/readKeys'
import { useCatalogData } from '../data/useHomeData'

const EMPTY = []
const VOTE_BOARD_PREVIEW = 8

/** Podium, top dishes, top foodies (renderTop() in index.html). */
export default function Top() {
  const { session } = useAuth()
  const { invalidate } = usePost()
  const uid = session?.user?.id
  const catalog = useCatalogData()
  const foodies = useQuery('top-foodies', fetchTopFoodies, { enabled: !!supabase, initialData: supabase ? undefined : EMPTY })
  const vote = useQuery(MY_VOTE_KEY, fetchMyVote, {
    enabled: !!supabase && !!uid,
    expiresAt: vote => vote.expiresAt,
    refreshAt: vote => vote?.expiresAt,
  })
  const gallery = useQuery(CANTEEN_GALLERY_KEY, fetchCanteenGallery, { enabled: !!supabase, initialData: supabase ? undefined : EMPTY })
  const error = catalog.error || foodies.error || vote.error || gallery.error
  const loaded = !!catalog.data && !!foodies.data && !!gallery.data && (!uid || !!vote.data)
  const catalogCanteens = catalog.data?.canteens
  const canteens = useMemo(() => catalogCanteens ? [...catalogCanteens].sort(byVotes) : EMPTY, [catalogCanteens])
  const foods = catalog.data?.foods ?? EMPTY
  const dishes = useMemo(() => foods.filter(f => totalRatings(f) >= TOP_DISH_MIN_RATINGS)
    .sort((a, b) => superPercent(b) - superPercent(a) || totalRatings(b) - totalRatings(a)).slice(0, 5), [foods])
  const nameOf = id => canteens.find(c => c.id === id)?.name ?? ''

  // Podium order: 2nd, 1st, 3rd
  const podium = [[canteens[1], 2, 150, '.25s'], [canteens[0], 1, 210, '0s'], [canteens[2], 3, 110, '.4s']].filter(([c]) => c)

  return (
    <section className="view"><div className="band"><div className="wrap">
      <div className="vh"><div><h2>Top this week</h2><p>Votes reset every Monday at 8am.</p></div></div>
      {error && <div className="card empty"><h3>Couldn't load the rankings</h3><p>Check your connection and try again.</p></div>}
      {!loaded && !error && <Loader label="Loading rankings" />}
      {loaded && <VotesChart canteens={canteens} />}
      {loaded && <VoteBoard canteens={canteens} myVote={vote.data?.canteenId ?? null} photos={gallery.data} onVoted={() => invalidate(...VOTE_READS)} />}

      {loaded && <>
      <div className="podium">
        {podium.map(([c, n, h, d]) => (
          <Link key={c.id} className="pod" to={`/canteens/${c.id}`} style={{ '--cc': c.colour, '--h': h + 'px', '--d': d }}>
            {n === 1 && <CrownIcon className="crown" />}
            <span className="pn">{c.name}</span><span className="pv">{plural(c.votes, 'vote')}</span>
            <div className="blk">{n}</div>
          </Link>
        ))}
      </div>

      <div className="two">
        <div className="card" style={{ overflow: 'hidden' }}>
          <div style={{ padding: '18px 18px 4px' }}><h3>Top dishes</h3></div>
          {dishes.map((f, i) => {
            const [chipClass, chipLabel] = ratingChip(f)
            return (
              <Link key={f.id} className="rk rise" to={`/canteens/${f.canteenId}`} style={{ '--i': i, textDecoration: 'none', color: 'inherit' }}>
                <span className="n">{i + 1}</span>
                <div className="mi">
                  <b title={f.name}>{f.name}</b><small>{nameOf(f.canteenId)} · Rs {f.price}</small>
                  <div className="bar" style={{ maxWidth: 260 }}><i style={{ '--w': superPercent(f) + '%', '--cc': 'var(--leaf)' }} /></div>
                </div>
                <span className={'rt ' + chipClass}>{chipLabel}</span>
              </Link>
            )
          })}
          {!dishes.length && <p className="rk" style={{ color: 'var(--mut)' }}>Dishes show up here once they have {TOP_DISH_MIN_RATINGS} rating.</p>}
        </div>
        <div>
          <h3 style={{ marginBottom: 12 }}>Top foodies</h3>
          <div className="foodies">
            {foodies.data.map((p, i) => (
              <Link key={p.user_id} className="card fd rise tilt" to={`/u/${p.user_id}`} style={{ '--i': i, textDecoration: 'none', color: 'inherit' }}>
                <Avatar name={p.full_name} url={p.avatar} />
                <b>{p.full_name}</b><small>{plural(p.plates, 'plate')}</small>
              </Link>
            ))}
          </div>
          {!foodies.data.length && <p style={{ color: 'var(--mut)' }}>Post a plate to get on the board.</p>}
        </div>
      </div>
      </>}
    </div></div></section>
  )
}

/** One-tap voting for any canteen. Tapping your current vote takes it back. */
function VoteBoard({ canteens, myVote, photos, onVoted }) {
  const { session } = useAuth()
  const { toast, confetti } = useFx()
  const gate = useSignInGate()
  const [busy, setBusy] = useState(null)
  const [showAll, setShowAll] = useState(false)
  const [local,setLocal]=useState({canteens,myVote})
  useEffect(()=>setLocal({canteens,myVote}),[canteens,myVote])
  const thumbs = firstPhotoByCanteen(photos)
  const list = useMemo(() => {
    const rows = [...local.canteens].sort((a, b) => (b.votes - a.votes) || a.name.localeCompare(b.name))
    if (showAll || rows.length <= VOTE_BOARD_PREVIEW) return rows
    const preview = rows.filter(c => c.votes > 0)
    if (preview.length >= VOTE_BOARD_PREVIEW) return preview
    return rows.slice(0, VOTE_BOARD_PREVIEW)
  }, [local.canteens, showAll])
  const hiddenZeroVotes = !showAll && local.canteens.some(c => c.votes === 0) && local.canteens.length > list.length

  const vote = async (c, e) => {
    if (busy || !gate('to vote')) return
    const btn = e.currentTarget
    setBusy(c.id)
    const previous=local
    const next=local.myVote===c.id?null:c.id
    setLocal({canteens:applyVote(local.canteens,local.myVote,next),myVote:next})
    try {
      if (next === null) {
        await removeVote()
        toast('Vote removed')
      } else {
        await castVote(c.id)
        voteHaptic()
        const [x, y] = centreOf(btn)
        confetti(x, y, 20)
        toast('You voted for ' + c.name)
        markLunchEngagement(session?.user?.id).catch(() => {})
      }
      onVoted()
    } catch (err) {
      setLocal(previous)
      toast(friendly(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="card vboard rise">
      <div className="mh"><h3>Vote your favourite</h3><span>One vote a week · tap again to take it back</span></div>
      <div className="vlist">
        {list.map(c => {
          const mine = local.myVote === c.id
          const total = local.canteens.reduce((n,x)=>n+x.votes,0)
          const pct = total ? Math.round(100*c.votes/total) : 0
          return (
            <div key={c.id} className={'vrow' + (mine ? ' mine' : '')}>
              <Link to={`/canteens/${c.id}`} className="vlink">
                <CanteenThumb canteen={c} photo={thumbs[c.id]} size={52} />
                <span className="vi"><b title={c.name}>{c.name}</b><small>{plural(c.votes, 'vote')} · {pct}% of votes</small><span className="vote-meter" aria-hidden="true"><i style={{width:pct+'%'}}/></span></span>
              </Link>
              <button className={'btn sm' + (mine ? ' voted' : '')} aria-pressed={mine} disabled={!!busy} onClick={e => vote(c, e)}>
                {busy===c.id?'Saving…':mine ? <><CheckIcon />Voted</> : <><TrophyIcon size={16} />Vote</>}
              </button>
            </div>
          )
        })}
      </div>
      {hiddenZeroVotes && (
        <button type="button" className="btn sm ghost wide" style={{ marginTop: 12 }} onClick={() => setShowAll(true)}>
          Show all canteens
        </button>
      )}
    </div>
  )
}
