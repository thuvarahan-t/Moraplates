import { useMemo, useRef, useState } from 'react'
import { Link } from './NavLinks'
import { castVote, friendly } from '../data/queries'
import { useCanteenPins } from '../data/useCanteenPins'
import { useAuth } from '../lib/auth'
import { voteHaptic } from '../lib/feedback'
import { centreOf, useFx } from '../lib/fx'
import { isLunchWindow, isMondayVoteOpen } from '../lib/mealWindow'
import { markLunchEngagement } from '../lib/lunchStreak'
import { usePost } from '../lib/post'
import { useSignInGate } from '../lib/useSignInGate'
import { VOTE_READS } from '../data/readKeys'
import '../styles/monday-vote.css'

export default function MondayVoteLine({ canteens, myVoteId, meal = null, now = Date.now() }) {
  const monday = isMondayVoteOpen(now)
  const { pins } = useCanteenPins(canteens)
  const { session } = useAuth()
  const gate = useSignInGate()
  const { toast, confetti } = useFx()
  const { invalidate } = usePost()
  const [busy, setBusy] = useState(false)
  const voteBtn = useRef(null)

  const ranked = useMemo(
    () => [...canteens].sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name)),
    [canteens],
  )
  const winner = ranked[0]
  const mine = canteens.find(c => c.id === myVoteId)
  const pinTarget = pins.map(id => canteens.find(c => c.id === id)).find(Boolean) || winner

  if (!session) return null
  // Off-Monday: hide standing line (plan). Monday only.
  if (!monday) return null

  const votePin = async () => {
    if (!pinTarget || !gate('to vote') || busy) return
    setBusy(true)
    try {
      await castVote(pinTarget.id)
      voteHaptic()
      if (voteBtn.current) {
        const [x, y] = centreOf(voteBtn.current)
        confetti(x, y, 20)
      }
      toast(`You voted for ${pinTarget.name}`)
      invalidate(...VOTE_READS)
      if (isLunchWindow(now)) markLunchEngagement(session.user.id).catch(() => {})
    } catch (e) {
      toast(friendly(e))
    } finally {
      setBusy(false)
    }
  }

  // During meal: text only, no filled vote button.
  if (meal) {
    return (
      <div className="monday-vote-line meal-quiet rise">
        <p>
          {mine
            ? <>Your vote is on <b>{mine.name}</b> · <Link to="/top">Standings</Link></>
            : <>Your vote is open{winner ? <> · early energy on {winner.name}</> : null} · <Link to="/top">Vote on Top</Link></>}
        </p>
      </div>
    )
  }

  return (
    <div className="monday-vote-line rise">
      {!mine ? (
        <>
          <p>
            <b>Your vote is open</b>
            {winner ? <> · early energy on {winner.name}</> : null}
          </p>
          {pinTarget && (
            <button ref={voteBtn} type="button" className="btn sm" disabled={busy} onClick={votePin}>
              Vote {pinTarget.name}
            </button>
          )}
        </>
      ) : (
        <p>
          <b>Your vote is on {mine.name}</b>
          {winner?.id === mine.id ? ' · leading this week' : winner ? <> · behind {winner.name}</> : null}
          {' · '}<Link to="/top">See standings</Link>
        </p>
      )}
    </div>
  )
}
