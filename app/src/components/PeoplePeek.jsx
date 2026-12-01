import { Link } from './NavLinks'
import Avatar from './Avatar'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { fetchPeople } from '../data/queries'
import { samplePosts } from '../data/feed'
import { useQuery } from '../data/useQuery'
import { queryKey } from '../data/queryCache'
import '../styles/people-peek.css'

/** Compact 2–3 avatar rediscovery peek — not a second hero. */
export default function PeoplePeek() {
  const { session } = useAuth()
  const uid = session?.user?.id
  const { data, loading } = useQuery(queryKey('people-peek', 3), async () => {
    if (supabase) return fetchPeople('', uid, 3)
    const all = [...new Map(samplePosts().map(p => [p.userId, { id: p.userId, ...p.author }])).values()]
    return all.slice(0, 3)
  })
  const rows = (data ?? []).filter(p => p.id !== uid).slice(0, 3)
  if (loading && !rows.length) return null
  if (!rows.length) return null

  const names = rows.map(p => p.name.split(' ')[0]).join(', ')

  return (
    <Link className="people-peek" to="/people">
      <div className="people-peek-avatars" aria-hidden="true">
        {rows.map(p => <Avatar key={p.id} name={p.name} url={p.avatar} />)}
      </div>
      <div className="people-peek-copy">
        <b>New foodies</b>
        <span>{names}</span>
      </div>
    </Link>
  )
}
