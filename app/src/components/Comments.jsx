import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAuth, useModeration } from '../lib/auth'
import { usePost } from '../lib/post'
import { supabase } from '../lib/supabase'
import { tapHaptic } from '../lib/feedback'
import { useSignInGate } from '../lib/useSignInGate'
import { addComment, deleteComment, fetchComments, friendly } from '../data/queries'
import { queryKey } from '../data/queryCache'
import { POST_READS } from '../data/readKeys'
import { useQuery } from '../data/useQuery'
import { moderateContent } from '../data/admin'
import { timeAgo } from '../lib/format'
import { Link } from './NavLinks'
import Avatar from './Avatar'
import { CloseIcon } from './icons'
import '../styles/comments.css'

function groupComments(list) {
  const byId = new Map(list.map(comment => [comment.id, comment]))
  const roots = new Map()
  const rootOf = comment => {
    const path = new Set()
    let root = comment
    while (byId.has(root.parentId) && !roots.has(root.id) && !path.has(root.id)) {
      path.add(root.id)
      root = byId.get(root.parentId)
    }
    const rootId = roots.get(root.id) ?? root.id
    for (const id of path) roots.set(id, rootId)
    return rootId
  }
  const threads = new Map()
  for (const comment of list) {
    const rootId = rootOf(comment)
    if (!threads.has(rootId)) threads.set(rootId, { root: byId.get(rootId), replies: [] })
    if (comment.id !== rootId) threads.get(rootId).replies.push({ comment, parent: byId.get(comment.parentId) })
  }
  return [...threads.values()]
}

export default function Comments({ postId, commentId, onClose, onCount }) {
  const dialog = useRef(null)
  const heading = useRef(null)
  const backdropPress = useRef(false)
  const title = useId()
  const close = () => dialog.current?.close()

  useLayoutEffect(() => {
    const sheet = dialog.current
    const viewport = window.visualViewport
    let frame = 0
    let height
    let bottom
    const positionSheet = () => {
      frame = 0
      if (!viewport) return
      const nextHeight = Math.round(viewport.height)
      const obscuredHeight = Math.round(window.innerHeight - viewport.height - viewport.offsetTop)
      const nextBottom = obscuredHeight > 2 ? obscuredHeight : 0
      if (nextHeight !== height) {
        height = nextHeight
        sheet.style.setProperty('--cm-viewport-height', `${height}px`)
      }
      if (nextBottom !== bottom) {
        bottom = nextBottom
        sheet.style.setProperty('--cm-viewport-bottom', `${bottom}px`)
      }
    }
    const schedulePosition = () => { if (!frame) frame = requestAnimationFrame(positionSheet) }

    positionSheet()
    if (!sheet.open) {
      sheet.showModal()
      heading.current?.focus({ preventScroll: true })
    }
    if (!viewport) return

    viewport.addEventListener('resize', schedulePosition)
    viewport.addEventListener('scroll', schedulePosition)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', schedulePosition)
      viewport.removeEventListener('scroll', schedulePosition)
    }
  }, [])

  return (
    <dialog className="cm-dialog" ref={dialog} onClose={onClose} aria-labelledby={title}
      onPointerDown={event => { backdropPress.current = event.target === event.currentTarget }}
      onClick={event => { if (backdropPress.current && event.target === event.currentTarget) close() }}>
      <header className="cm-header">
        <h2 id={title} ref={heading} tabIndex={-1}>Comments</h2>
        <button className="cm-close" type="button" aria-label="Close comments" onClick={close}><CloseIcon size={20} /></button>
      </header>
      {supabase ? <CommentThread postId={postId} commentId={commentId} onCount={onCount} close={close} />
        : <p className="cm-status">Comments are available when a live project is connected.</p>}
    </dialog>
  )
}

function CommentRow({ comment, parent, onReply, onDelete, close, busy, activeRef }) {
  const path = `/u/${comment.userId}`
  return (
    <div className="cm-row" ref={activeRef}>
      <Link className="cm-avatar" to={path} aria-label={`${comment.author}'s profile`} onClick={close}>
        <Avatar name={comment.author} url={comment.avatar} />
      </Link>
      <div className="cm-content">
        <p>
          <Link className="cm-name" to={path} onClick={close}>{comment.author}</Link>{' '}
          {parent && <><Link className="cm-target" to={`/u/${parent.userId}`} onClick={close}>@{parent.author}</Link>{' '}</>}
          {comment.body}
        </p>
        <div className="cm-meta">
          <small>{timeAgo(comment.createdAt)}</small>
          {onReply && <button className="cm-text-button" type="button" disabled={busy} onClick={onReply}>Reply</button>}
          {onDelete && <button className="cm-text-button" type="button" disabled={busy} onClick={onDelete}>Delete</button>}
        </div>
      </div>
    </div>
  )
}

function CommentThread({ postId, commentId, onCount, close }) {
  const { ready, session, profile } = useAuth()
  const { allowed } = useModeration()
  const { cache } = usePost()
  const gate = useSignInGate()
  const input = useRef(null)
  const activeRow = useRef(null)
  const checkedComment = useRef(null)
  const replyListId = useId()
  const commentsKey = queryKey('comments', postId)
  const { data: fetchedThread, error: loadError, loading, reload } = useQuery(commentsKey, () => fetchComments(postId))
  const [editedThread, setEditedThread] = useState(null)
  const thread = editedThread && editedThread.source === fetchedThread ? editedThread.data : fetchedThread
  const [showLoader, setShowLoader] = useState(false)
  const [writeError, setWriteError] = useState('')
  const [expanded, setExpanded] = useState({})
  const [postedId, setPostedId] = useState(null)
  const [replyTo, setReplyTo] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const groups = useMemo(() => groupComments(thread?.list ?? []), [thread])
  const linkedThread = commentId && groups.find(({ root, replies }) =>
    root.id === commentId || replies.some(({ comment }) => comment.id === commentId))
  const linkedRootId = linkedThread?.root.id
  const activeCommentId = replyTo?.comment.id ?? postedId ?? commentId

  useEffect(() => {
    if (!ready || !commentId || checkedComment.current === commentId) return
    checkedComment.current = commentId
    const cached = cache.fresh(commentsKey)
    // A newly notified reply can be newer than a cached thread. A cold read already
    // fetches the thread, so only revalidate when the current link would reuse the cache.
    if (cached && !cache.pending(commentsKey) && !cached.list.some(comment => comment.id === commentId)) reload()
  }, [ready, commentId, cache, commentsKey, reload])

  useEffect(() => {
    if (!loading) {
      setShowLoader(false)
      return
    }
    const timer = setTimeout(() => setShowLoader(true), 120)
    return () => clearTimeout(timer)
  }, [loading])

  useEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest' })
  }, [activeCommentId, linkedRootId])

  const canWrite = reason => {
    if (gate(reason)) return true
    if (ready && !session) close()
    return false
  }
  const cancelReply = () => {
    setReplyTo(null)
    setWriteError('')
    input.current?.focus()
  }

  function updateThread(change) {
    const current = cache.read(commentsKey) ?? thread
    const next = { ...current, list: change(current.list) }
    setEditedThread({ source: fetchedThread, data: next })
    cache.evict(commentsKey)
    void cache.load(commentsKey, () => next)
  }

  const send = async event => {
    event.preventDefault()
    const body = text.trim()
    if (busy || !thread || !body || !canWrite(replyTo ? 'to reply' : 'to comment')) return
    setBusy(true)
    setWriteError('')
    try {
      const comment = await addComment(postId, body, replyTo?.comment.id)
      tapHaptic(10)
      updateThread(list => list.some(row => row.id === comment.id) ? list : [...list, comment])
      if (replyTo) setExpanded(previous => ({ ...previous, [replyTo.rootId]: true }))
      setPostedId(comment.id)
      cache.evict(...POST_READS)
      setText('')
      setReplyTo(null)
      onCount?.(1)
    } catch (error) {
      setWriteError(friendly(error))
    } finally {
      setBusy(false)
    }
  }

  const remove = async ({ id, userId }) => {
    const own = userId === session?.user?.id
    if (busy || (!own && !allowed)) return
    if (!own && !window.confirm('Delete this comment? This cannot be undone.')) return
    setBusy(true)
    setWriteError('')
    try {
      if (own) await deleteComment(id)
      else await moderateContent('comments', id)
      cache.evict(...POST_READS)
      updateThread(list => list.filter(comment => comment.id !== id)
        .map(comment => comment.parentId === id ? { ...comment, parentId: null } : comment))
      if (replyTo?.comment.id === id || replyTo?.rootId === id) setReplyTo(null)
      onCount?.(-1)
    } catch (error) {
      setWriteError(friendly(error))
    } finally {
      setBusy(false)
    }
  }

  const renderComment = (comment, rootId, parent) => (
    <CommentRow comment={comment} parent={parent} close={close} busy={busy}
      activeRef={activeCommentId === comment.id ? activeRow : undefined}
      onReply={thread.repliesEnabled ? () => {
        if (!canWrite('to reply')) return
        setPostedId(null)
        setReplyTo({ comment, rootId })
        setWriteError('')
        input.current?.focus()
      } : undefined}
      onDelete={allowed || comment.userId === session?.user?.id ? () => remove(comment) : undefined} />
  )

  return (
    <>
      <div className="cm-thread">
        {loadError ? (
          <div className="cm-status">
            <p role="alert">Couldn’t load comments.</p>
            <button className="cm-text-button" type="button" onClick={reload}>Retry</button>
          </div>
        ) : !thread ? <p className="cm-status" role={showLoader ? 'status' : undefined}>
          {showLoader ? 'Loading comments…' : <span aria-hidden="true">&nbsp;</span>}
        </p>
          : !groups.length ? <p className="cm-status">No comments yet.</p>
            : <ol className="cm-list" role="list">
              {groups.map(({ root, replies }) => {
                const listId = `${replyListId}-${root.id}`
                const isExpanded = expanded[root.id] ?? (root.id === linkedRootId)
                return (
                  <li key={root.id}>
                    {renderComment(root, root.id)}
                    {replies.length > 0 && (
                      <div className="cm-replies">
                        <button className="cm-text-button cm-expand" type="button" aria-expanded={isExpanded} aria-controls={listId}
                          onClick={() => setExpanded(previous => ({ ...previous, [root.id]: !isExpanded }))}>
                          {isExpanded ? 'Hide replies' : `View ${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}`}
                        </button>
                        <ol className="cm-list cm-reply-list" id={listId} role="list" hidden={!isExpanded}>
                          {isExpanded && replies.map(({ comment, parent }) => (
                            <li key={comment.id}>{renderComment(comment, root.id, parent.id === root.id ? null : parent)}</li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </li>
                )
              })}
            </ol>}
      </div>
      <footer className="cm-footer">
        {replyTo && (
          <div className="cm-replying">
            <span>Replying to <b>{replyTo.comment.author}</b></span>
            <button className="cm-close" type="button" disabled={busy} aria-label="Cancel reply" onClick={cancelReply}><CloseIcon size={16} /></button>
          </div>
        )}
        {writeError && <p className="cm-write-error" role="alert">{writeError}</p>}
        {session ? (
          <form className="cm-composer" onSubmit={send}>
            {profile && <Avatar name={profile.fullName} url={profile.avatar} />}
            <input ref={input} maxLength={300} placeholder={replyTo ? 'Write a reply…' : 'Add a comment…'} value={text}
              readOnly={busy} onChange={event => setText(event.target.value)} aria-label={replyTo ? 'Add a reply' : 'Add a comment'} />
            <button className="cm-send" type="submit" disabled={busy || !thread || !text.trim()}>{busy ? 'Saving…' : 'Post'}</button>
          </form>
        ) : (
          <button className="cm-send cm-sign-in" type="button" disabled={!ready} onClick={() => canWrite('to comment')}>Sign in to comment</button>
        )}
      </footer>
    </>
  )
}
