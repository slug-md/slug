import {expect, it} from 'vitest'
import {content} from '../staging/content'
import {sanitizeArticle} from '../worker/sanitize-article'

it('keeps the benchmark prose distribution stable and retains Markdown features after sanitization', async () => {
  const posts = Array.from({length: 100}, (_, i) => content(i))
  expect(new Set(posts.map(p => p.title)).size).toBe(100)
  expect(new Set(posts.map(p => p.html)).size).toBe(100)
  expect(posts.filter(p => p.words < 500)).toHaveLength(40)
  expect(posts.filter(p => p.words >= 500 && p.words < 1200)).toHaveLength(40)
  expect(posts.filter(p => p.words >= 1200)).toHaveLength(20)
  const post = content(9997)
  const html = await sanitizeArticle(post.html, 'https://writer1.example/posts10000/posts/9997', new Map())
  expect(html).toContain(post.title)
  for (const token of [
    '<ul',
    '<ol',
    '<blockquote',
    '<table',
    '<pre',
    '<span class="pl-',
    'https://www.openstreetmap.org/',
  ])
    expect(html).toContain(token)
  for (const heading of post.toc) expect(html).toContain('id="article-' + heading.id + '"')
  expect(html).not.toContain('@@icon@@')
  expect(html).not.toContain('<img')
})
