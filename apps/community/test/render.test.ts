import {expect, it} from 'vitest'
import {loadPage, type PageContext} from '../worker/render'
import {matchPage} from '../src/router'

const origin = 'https://community.example'
const session = {viewer: null, demo: false, moderator: false}
function load(path: string) {
  return loadPage({
    db: {} as PageContext['db'],
    url: new URL(origin + path),
    session,
    github: {name: 'Private', bio: 'Not published', website: null, avatarUrl: null, observedAt: 1},
  })
}

it('keeps service links outside the client router and accepts optional canonical slugs', () => {
  for (const path of ['/auth/login?community=1', '/thread/', '/api/posts', '/feed.xml', '/assets/app.js', '//new/']) {
    expect(matchPage(new URL(origin + path))).toBeUndefined()
  }
  for (const suffix of ['', '/title', '/old/title']) {
    expect(matchPage(new URL(origin + '/articles/id' + suffix))).toMatchObject({view: 'article', params: {id: 'id'}})
  }
})

it('returns public props without request bindings or a private GitHub snapshot', async () => {
  expect(await load('/new?topic=maps')).toEqual({view: 'new', props: {session, topic: 'maps'}})
  expect(await load('/following/topics')).toEqual({view: 'topics', props: {session, signIn: true}})
  expect(await load('/bookmarks')).toEqual({view: 'bookmarks', props: {session, signIn: true}})
  expect(await load('/blogs')).toMatchObject({view: 'error', status: 401})
})

it('normalizes project links without accepting extra segments or encoded separators', async () => {
  expect(await load('/articles/?q=maps')).toEqual({redirect: '/articles?q=maps'})
  expect(await load('/?topic=MAPS&kind=article')).toEqual({redirect: '/topics/maps?kind=article'})
  expect(await load('/topics/maps%2Fprivate')).toMatchObject({view: 'error', status: 404})
  expect(await load('/following/authors/extra')).toMatchObject({view: 'error', status: 404})
})
