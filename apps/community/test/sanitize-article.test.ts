import {expect, it} from 'vitest'
import {sanitizeArticle} from '../worker/sanitize-article'

const url = 'https://blog.example/journal/posts/100%25'
const render = (html: string) => sanitizeArticle(html, url)

it('resolves article resources against Pages while preserving encoded paths and local heading links', async () => {
  const result = await render(`
    <h2 id="旅行"><a class="anchor" href="#旅行">Go</a> Travel</h2>
    <a href="/journal/posts/100%25#%E6%97%85%E8%A1%8C">Top</a>
    <a href="./%2541#jump">Next</a>
    <a href="https://example.com/posts/a">External</a>
    <img src="../assets/%25%20map.png" width="120" alt="Map" loading="lazy">
  `)
  expect(result).toContain('id="article-旅行"')
  expect(result.match(/href="#article-%E6%97%85%E8%A1%8C"/g)).toHaveLength(2)
  expect(result).toContain('href="https://blog.example/journal/posts/%2541#jump" rel="ugc noreferrer"')
  expect(result).toContain('href="https://example.com/posts/a"')
  expect(result).toContain(
    'src="https://blog.example/journal/assets/%25%20map.png" width="120" alt="Map" loading="lazy"',
  )
})

it('preserves Slug code tokens, disclosure, footnotes, task lists and heading icons', async () => {
  const result = await render(`
    <details open><summary>Example</summary><pre><code class="language-ts"><span class="pl-k">const</span> a = 1</code></pre></details>
    <h2 id="footnote-label"><a class="anchor" href="#footnote-label"><svg class="octicon octicon-link" width="16" viewBox="0 0 16 16"><path d="M1 1"></path></svg></a>Notes</h2>
    <a href="#fn" aria-describedby="footnote-label">1</a>
    <input type="checkbox" checked disabled>
  `)
  expect(result).toContain('<details open><summary>Example</summary>')
  expect(result).toContain('<code class="language-ts"><span class="pl-k">const</span>')
  expect(result).toContain('<svg class="octicon octicon-link"')
  expect(result).toContain('aria-describedby="article-footnote-label"')
  expect(result).toContain('checked disabled type="checkbox"')
})

it('retains only static MathJax and Mermaid geometry and scopes glyphs to their formula', async () => {
  const result = await render(`
    <mjx-container class="MathJax" display="true">
      <svg viewBox="0 0 90 80" onload="unsafe()">
        <defs><path id="letter" d="M0 0L5 5"/></defs>
        <g transform="scale(1,-1)"><use xlink:href="#letter"/><use href="https://unsafe.example/"/></g>
        <style>unsafe</style><foreignObject><p>unsafe</p></foreignObject>
        <animate attributeName="unsafe"/><image href="unsafe"/>
      </svg>
    </mjx-container>
    <figure class="mermaid-diagram"><div class="mermaid-diagram-light">
      <svg style="unsafe"><path d="M2 3" fill="url(unsafe)" stroke="var(--_l)"/>
        <rect fill="var(--_mb)"/><text fill="var(--_nt)">Read</text><use href="#letter"/>
      </svg>
    </div></figure>
  `)
  expect(result).toContain('<mjx-container class="MathJax" display="true">')
  expect(result.match(/<path d="M0 0L5 5">/g)).toHaveLength(1)
  expect(result).toContain('<g transform="scale(1,-1)">')
  expect(result).toContain('<path d="M2 3" stroke="currentColor">')
  expect(result).toContain('<rect fill="var(--bgColor-muted)">')
  expect(result).toContain('<text fill="currentColor">Read</text>')
  expect(result).not.toMatch(/unsafe|<use|foreignObject|<defs|<animate|<image|<style/i)
})

it('drops executable markup, publisher CSS, input forms and unsafe URL fields', async () => {
  const result = await render(`
    <base href="https://unsafe.example/">
    <h1 id="comments" name="unsafe" style="unsafe" onclick="unsafe">Hello</h1>
    <script>unsafe()</script><style>unsafe</style><iframe src="unsafe"></iframe>
    <form action="unsafe"><button>unsafe</button></form>
    <svg onload="unsafe"><script>unsafe</script></svg>
    <img alt="Photo" onerror="unsafe" src="data:image/svg+xml,unsafe" srcset="unsafe">
    <a name="unsafe" href="jav&#x09;ascript:unsafe()">Bad</a>
    <a href="https://user:unsafe@example.com" ping="unsafe">Bad</a>
    <blockquote cite="unsafe"><span class="unsafe">Text</span></blockquote>
    <a href="good">Good</a>
  `)
  expect(result).toContain('<h1 id="article-comments">Hello</h1>')
  expect(result).toContain('href="https://blog.example/journal/posts/good"')
  expect(result).not.toMatch(/unsafe|<script|<style|<form|<button|<iframe|<base|<svg| on\w+=|srcset|javascript:|data:/i)
})
