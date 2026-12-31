import {createRouter} from '@solidjs/router'

// The Worker and the client must agree on which links belong to Community.
// OAuth, hosted Comments, feeds, downloads and external URLs stay native.
const routes = {
  timeline: ['/', '/articles', '/topics/:topic', '/following'],
  topics: ['/topics', '/following/topics'],
  authors: '/following/authors',
  bookmarks: '/bookmarks',
  blogs: '/blogs',
  new: '/new',
  discussion: '/discussions/:id/*slug',
  article: '/articles/:id/*slug',
  member: '/users/:id/*login',
}

export const Router = createRouter({
  routes: Object.entries(routes).map(([view, path]) => ({path, info: {view}})),
  explicitLinks: true,
})

export function matchPage(url: URL) {
  if (url.pathname.startsWith('//')) return
  const [match] = Router.match(url.href)
  if (!match) return
  // Solid Router matches static segments case-insensitively. Use the declared
  // prefix for dispatch while preserving the original IDs and encoded slugs.
  const prefix = match.pattern.split(/\/[:*]/, 1)[0]
  const pathname = (prefix + url.pathname.slice(prefix.length)).replace(/\/$/, '') || '/'
  return {view: match.info!.view as keyof typeof routes, params: match.params, pathname}
}

export const pageType = 'application/vnd.slug.community+json'
