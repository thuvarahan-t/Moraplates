import { useLayoutEffect } from 'react'
import { Outlet, useLocation } from 'react-router'
import Header from './components/Header'
import BottomNav from './components/BottomNav'
import { PostProvider } from './lib/post'
import { useAuth } from './lib/auth'
import { ChunkBoundary } from './lib/lazyChunk'
import Loader from './components/Loader'
import InstallPrompt from './components/InstallPrompt'
import HelenaChat from './components/AskMoraPlates'

export default function Layout() {
  const { pathname } = useLocation()
  const { profile, ready, session, pendingUserId } = useAuth()
  const fullName = profile?.fullName ?? session?.user.user_metadata?.full_name
  const firstName = typeof fullName === 'string' ? fullName.trim().split(/\s+/, 1)[0] : ''
  const helenaKey = pendingUserId ?? session?.user?.id ?? 'guest'
  const minimalChrome = pathname === '/welcome'
  useLayoutEffect(() => { window.scrollTo(0, 0) }, [pathname])

  return (
    <PostProvider>
      {!minimalChrome && <Header />}
      {/* Keyed by path so each view remounts and replays its entrance animation. */}
      <main className={minimalChrome ? 'welcome-main' : undefined}>
        {ready ? <ChunkBoundary key={pathname} fallback={<Loader />}><Outlet context={firstName} /></ChunkBoundary> : <Loader />}
      </main>
      {!minimalChrome && <BottomNav />}
      {!minimalChrome && <InstallPrompt />}
      <HelenaChat key={helenaKey} ready={ready} visible={!minimalChrome}
        accessToken={session?.access_token} studentId={session?.user?.id} firstName={session ? firstName : ''} />
    </PostProvider>
  )
}
