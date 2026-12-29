import {readdirSync} from 'node:fs'
import {expect, test} from '@playwright/test'

const securityHeaders = {
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
}

test('reserves immutable caching for the built thread scripts and styles', async ({request}) => {
  // The cache rule also covers lazy chunks, including math and diagram renderers.
  for (const file of readdirSync(new URL('../dist/client/assets/', import.meta.url))) {
    expect(file).toMatch(/-[\w-]{8,}\.\w+$/)
  }

  const thread = await request.get('/thread/')
  const html = await thread.text()
  const assets = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(js|css))"/g))
  expect(assets.map(match => match[2])).toEqual(expect.arrayContaining(['js', 'css']))

  for (const [, path, extension] of assets) {
    const response = await request.get(path)
    expect(response.status(), path).toBe(200)
    expect(response.headers(), path).toMatchObject({
      ...securityHeaders,
      'cache-control': 'public, max-age=31536000, immutable',
      'content-type': expect.stringContaining(extension === 'js' ? 'javascript' : 'text/css'),
    })
  }

  const missing = await request.get('/assets/missing-AbCd1234.js')
  expect(missing.status()).toBe(404)
  expect(missing.headers()['cache-control']).toBe('private, no-store')
})

test('keeps document framing specific to the parent and dynamic responses private', async ({request, baseURL}) => {
  const privateHeaders = {...securityHeaders, 'cache-control': 'private, no-store'}
  const embedded = '/thread/?embed=1&owner=author&repo=journal&article='
  for (const [path, ancestor] of [
    ['/', "'none'"],
    ['/thread/', "'none'"],
    ['/%74hread/', "'none'"],
    [baseURL + '//thread/', "'none'"],
    [embedded + 'https://blog.example/posts/first', 'https://blog.example'],
    [embedded + 'https://other.example/posts/first', 'https://other.example'],
  ]) {
    const response = await request.get(path)
    expect(response.status(), path).toBe(200)
    expect(response.headers(), path).toMatchObject(privateHeaders)
    expect(response.headers()['content-security-policy'].split('frame-ancestors ')[1]).toBe(ancestor)
  }

  // Missing parameters stop each request before any GitHub or OAuth calls.
  for (const path of ['/api/thread', '/auth/login', '/auth/callback']) {
    const response = await request.get(path)
    expect(response.status(), path).toBe(400)
    expect(response.headers(), path).toMatchObject(privateHeaders)
  }
})
