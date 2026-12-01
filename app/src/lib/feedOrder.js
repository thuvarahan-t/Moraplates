/** Pure feed card ordering used by the home feed (keeps prior batches stable). */
export function computePostOrder({ posts, freshCount, scope, sort, previous = null }) {
  const sameOrder = previous?.scope === scope && previous?.sort === sort && previous.ids.length <= posts.length
  let ids = sameOrder ? previous.ids : []
  if (!sameOrder || ids.length !== posts.length) {
    const compare = sort === 'hot' ? (a, b) => b.likes - a.likes : (a, b) => b.createdAt - a.createdAt
    const split = Math.max(ids.length, freshCount)
    const freshIds = posts.slice(ids.length, split).sort(compare).map(p => p.id)
    const pastIds = posts.slice(split).sort(compare).map(p => p.id)
    ids = [...ids, ...freshIds, ...pastIds]
  }
  return { scope, sort, ids }
}

export function orderedPosts(posts, orderIds) {
  const byId = new Map(posts.map(p => [p.id, p]))
  return orderIds.map(id => byId.get(id)).filter(Boolean)
}
