const BASE = 'MoraPlates'

const STATIC = {
  '/': BASE,
  '/welcome': `Sign in · ${BASE}`,
  '/canteens': `Canteens · ${BASE}`,
  '/canteens/new': `Add a canteen · ${BASE}`,
  '/top': `Top plates · ${BASE}`,
  '/profile': `Your profile · ${BASE}`,
  '/people': `People · ${BASE}`,
  '/admin': `Admin · ${BASE}`,
}

export function setDocumentTitle(title) {
  if (typeof document === 'undefined') return
  document.title = title?.trim() ? title : BASE
}

/** Route-level titles; pages with loaded entities should call setDocumentTitle themselves. */
export function titleForPath(pathname) {
  if (STATIC[pathname]) return STATIC[pathname]
  if (pathname.startsWith('/canteens/') && pathname.includes('/foods/')) return `Food · ${BASE}`
  if (pathname.startsWith('/canteens/')) return `Canteen · ${BASE}`
  if (pathname.startsWith('/posts/')) return `Plate · ${BASE}`
  if (pathname.startsWith('/u/')) return `Profile · ${BASE}`
  return BASE
}
