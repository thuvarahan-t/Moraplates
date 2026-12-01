import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { Link } from '../components/NavLinks'
import PostCard from '../components/PostCard'
import Loader from '../components/Loader'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { fetchCanteenRecord, fetchPosts } from '../data/queries'
import { useQuery } from '../data/useQuery'
import { queryKey } from '../data/queryCache'
import { samplePosts, useLikeToggle } from '../data/feed'
import { SAMPLE_CANTEENS } from '../data/sample'
import { usePost } from '../lib/post'
import { setDocumentTitle } from '../lib/documentTitle'
export default function PostDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [search, setSearch] = useSearchParams()
  const commentId = search.get('comment')
  const { session } = useAuth()
  const { cache } = usePost()
  const uid = session?.user?.id
  const { data, loading, error, reload } = useQuery(queryKey('post', id), () => supabase ? fetchPosts(uid,{postId:id,limit:1}) : Promise.resolve(samplePosts().filter(p => p.id === id)))
  const canteenId = data?.[0]?.canteenId
  const { data: place } = useQuery(queryKey('canteen-record', canteenId), () => fetchCanteenRecord(canteenId, cache), {
    enabled: !!supabase && !!canteenId,
    initialData: !supabase ? { canteen: SAMPLE_CANTEENS.find(row => row.id === canteenId) } : undefined,
    expiresAt: data => data.expiresAt,
    refreshOnExpiry: !!supabase,
    hideExpired: true,
  })
  const [posts,setPosts] = useState(() => data ?? [])
  const ref = useRef(posts); ref.current = posts
  useEffect(() => setPosts(data || []),[data])
  const like = useLikeToggle(ref,setPosts)
  function closeLinkedComment() {
    setSearch(current => {
      const next = new URLSearchParams(current)
      next.delete('comment')
      return next
    }, { replace: true, preventScrollReset: true })
  }

  useEffect(() => {
    const post = posts[0]
    if (!post) return
    const label = post.food?.name || 'Plate'
    setDocumentTitle(`${label} · MoraPlates`)
  }, [posts])

  return <section className="view"><div className="band"><div className="wrap narrow">
    <Link className="back" to="/">Back to feed</Link>
    {loading && !data ? <Loader label="Loading plate"/> : error ? <div className="card empty"><h3>Couldn't load this plate</h3><button className="btn sm" onClick={reload}>Retry</button></div> : posts.length ? <PostCard key={posts[0].id} post={posts[0]} canteen={place?.canteen} onLike={like} onDeleted={()=>navigate('/', { replace: true })}
      commentId={posts[0].id === id ? commentId : undefined} onCloseLinkedComment={closeLinkedComment}/> : <div className="card empty"><h3>Plate unavailable</h3><p>It may have been deleted.</p></div>}
  </div></div></section>
}
