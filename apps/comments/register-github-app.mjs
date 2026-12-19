import {randomUUID} from 'node:crypto'
import {readFileSync, writeFileSync, mkdtempSync} from 'node:fs'
import {createServer} from 'node:http'
import {homedir} from 'node:os'
import {join} from 'node:path'

const manifest = readFileSync(new URL('./github-app-manifest.json', import.meta.url), 'utf8')
const redirect = new URL(JSON.parse(manifest).redirect_url)
if (redirect.hostname !== '127.0.0.1') throw new Error('Expected a loopback redirect')
const state = randomUUID()
const action = 'https://github.com/organizations/slug-md/settings/apps/new?state=' + state
let busy = false

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Content-Type', 'text/plain; charset=utf-8')
  if (req.headers.host !== redirect.host || req.method !== 'GET') return res.writeHead(400).end()
  const url = new URL(req.url, redirect)
  if (url.pathname === '/') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; form-action https://github.com",
    )
    return res.end(`<!doctype html><title>Register Slug</title>
      <form method="post" action="${action}">
        <input type="hidden" name="manifest" value="${manifest.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')}">
        <button>Review Slug on GitHub for slug-md</button>
      </form>`)
  }
  const code = url.searchParams.get('code')
  if (url.pathname !== redirect.pathname || url.searchParams.get('state') !== state || !code || busy)
    return res.writeHead(400).end('Invalid registration request.')
  busy = true
  try {
    const file = join(mkdtempSync(join(homedir(), '.slug-app-')), 'credentials.json')
    const response = await fetch(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
      method: 'POST',
      headers: {Accept: 'application/vnd.github+json'},
      redirect: 'error',
    })
    if (!response.ok) throw new Error('GitHub returned HTTP ' + response.status)
    const credentials = await response.json()
    writeFileSync(file, JSON.stringify(credentials, null, 2), {flag: 'wx', mode: 0o600})
    console.log('Private credentials saved to', file)
    res.end('Registration complete. Check your terminal for the credentials file.')
    server.close()
  } catch (error) {
    busy = false
    console.error('Registration failed.', error.message)
    res.writeHead(502).end('Registration failed. Check your terminal and GitHub App settings.')
  }
})
server.listen(Number(redirect.port), redirect.hostname, () => console.log('Open', redirect.origin))
