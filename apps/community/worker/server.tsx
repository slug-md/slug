import {generateHydrationScript, renderToString} from '@solidjs/web'
import manifest from 'virtual:solid-manifest'
import {App, type Boot} from '../src/App'
import {pageType} from '../src/router'
import {loadPage} from './render'
import type {renderPage as RenderPage} from './server.worker'

// Client filenames come from this build, including the CSS shared by the
// entry's static imports. Keep on-demand comment renderers off the critical path.
function clientFiles() {
  if (manifest.resolve || !manifest._entry) throw new Error('Missing Community client manifest')
  const entries = manifest
  const css = new Set<string>()
  const seen = new Set<string>()
  function visit(key: string) {
    if (seen.has(key)) return
    seen.add(key)
    const record = entries[key]
    for (const child of record.imports ?? []) visit(child)
    for (const file of record.css ?? []) css.add(file)
  }
  visit(manifest._entry)
  if (!css.size) throw new Error('Missing Community stylesheet')
  return {
    script: '/' + manifest[manifest._entry].file,
    styles: Array.from(css, file => '<link rel="stylesheet" href="/' + file + '">').join(''),
  }
}

const {script, styles} = clientFiles()

function document(boot: Boot, url: URL, nonce: string) {
  let head = ''
  const html = renderToString(() => <App url={url.href} boot={boot} />, {
    nonce,
    onHead: value => (head = value),
  })
  // The browser can read the already-rendered article from the document.
  // Escape every '<' so user text cannot close the inline data block.
  const article = boot.page.view === 'article' ? boot.page.props.data.body : null
  const data = JSON.stringify(boot, (_, value) =>
    article && value === article ? {...article, html: ''} : value,
  ).replaceAll('<', '\\u003c')
  return `<!doctype html><html lang="en" data-color-mode="auto" data-light-theme="light" data-dark-theme="dark">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<link rel="alternate" type="application/atom+xml" title="Slug Community" href="/feed.xml">
${head}${styles}${generateHydrationScript({nonce})}<script type="module" src="${script}"></script></head>
<body><div id="app">${html}</div><script id="community" type="application/json">${data}</script></body></html>`
}

export const renderPage: typeof RenderPage = async (ctx, nonce, request) => {
  const page = await loadPage(ctx)
  if ('redirect' in page) return Response.redirect(new URL(page.redirect, ctx.url), 308)
  const status = page.view === 'error' ? page.status : 200
  const boot = {version: script, page}
  const data = request.headers.get('Accept') === pageType
  const body = request.method === 'HEAD' ? null : data ? JSON.stringify(boot) : document(boot, ctx.url, nonce)
  return new Response(body, {
    status,
    headers: {Vary: 'Accept', 'Content-Type': data ? pageType : 'text/html; charset=utf-8'},
  })
}
