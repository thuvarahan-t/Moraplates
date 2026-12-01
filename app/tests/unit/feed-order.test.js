import test from 'node:test'
import assert from 'node:assert/strict'
import { computePostOrder, orderedPosts } from '../../src/lib/feedOrder.js'

const posts = [
  { id: 'a', likes: 1, createdAt: 3 },
  { id: 'b', likes: 5, createdAt: 2 },
  { id: 'c', likes: 2, createdAt: 1 },
]

test('latest sort ranks by createdAt and keeps previous batch order when appending', () => {
  const first = computePostOrder({ posts: posts.slice(0, 2), freshCount: 2, scope: 'all', sort: 'new' })
  assert.deepEqual(first.ids, ['a', 'b'])
  const second = computePostOrder({
    posts, freshCount: 2, scope: 'all', sort: 'new', previous: first,
  })
  assert.deepEqual(second.ids, ['a', 'b', 'c'])
})

test('hot sort ranks by likes and resets when sort changes', () => {
  const latest = computePostOrder({ posts, freshCount: 3, scope: 'all', sort: 'new' })
  const hot = computePostOrder({
    posts, freshCount: 3, scope: 'all', sort: 'hot', previous: latest,
  })
  assert.deepEqual(hot.ids, ['b', 'c', 'a'])
})

test('orderedPosts drops missing ids', () => {
  assert.deepEqual(orderedPosts(posts, ['b', 'missing', 'a']).map(p => p.id), ['b', 'a'])
})
