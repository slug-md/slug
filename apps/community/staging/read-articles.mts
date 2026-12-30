// Compare full server-rendered article responses on one read-only deployment.
// Fetch each URL once. Changing the post index by a multiple of ten preserves
// both the Markdown template and the image distribution of the rich fixture.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {articleUrl} from '../src/urls'

const origin = process.env.SLUG_STAGE_ORIGIN
assert(origin && /^https:\/\/slug-community-staging(?:-t[23])?\.[a-z0-9-]+\.workers\.dev$/.test(origin))
interface Sample {
  id: string
  title: string
  canonical_url: string
  packed: number
}
const input = JSON.parse(readFileSync(0, 'utf8'))
const rows: Sample[] = input[0]?.results ?? input
const articles = new Map(rows.map(row => [row.canonical_url, row]))
assert.equal(articles.size, 72)
const warm = await fetch(origin + '/articles', {redirect: 'error'})
assert.equal(warm.status, 200)
await warm.arrayBuffer()
let pair = 0
for (const posts of [100, 1000, 10000]) {
  for (const writer of [1, 2]) {
    const base = 'https://writer' + writer + '.example/posts' + posts + '/posts/'
    for (let i = 1; i <= 6; i++) {
      pair++
      // Reverse the order for the second writer to balance both orders
      // independently for each template and publication size.
      for (const packed of (i + writer) % 2 ? [1, 0] : [0, 1]) {
        const row = articles.get(base + (packed ? 11 * i : i))
        assert(row && row.packed === packed)
        const url = origin + articleUrl(row.id, row.title)
        const start = performance.now()
        const response = await fetch(url, {redirect: 'error'})
        const html = await response.text()
        const elapsedMs = Math.round(performance.now() - start)
        assert.equal(response.status, 200)
        assert(html.includes(row.canonical_url) && html.includes('<article'))
        const colo = response.headers.get('CF-Ray')?.split('-').at(-1)
        console.log(JSON.stringify({pair, posts, writer, packed, elapsedMs, bytes: Buffer.byteLength(html), colo}))
      }
    }
  }
}
