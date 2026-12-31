// Run after building both apps. Unlike the demo, this exercises the production
// service binding, including the assets referenced by the actual thread HTML.
import assert from 'node:assert/strict'
import {execFileSync, spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {experimental_readRawConfig} from 'wrangler'

const host = '127.0.0.1'
const listener = createServer().listen(0, host)
await once(listener, 'listening')
const port = listener.address().port
listener.close()
const origin = `http://${host}:${port}`

async function check(path, status = 200, headers = {}) {
  const response = await fetch(origin + path, {headers, redirect: 'manual', signal: AbortSignal.timeout(10000)})
  assert.equal(response.status, status, `${path} returned ${response.status}, expected ${status}`)
  return response
}

async function smokeTest() {
  // This anonymous route does not require a populated forum database. Check
  // the actual Worker render, CSP and hashed client files as one publication.
  const page = await check('/new?topic=maps')
  const source = await page.text()
  assert.match(source, /<title[^>]*>New post · Slug Community<\/title>/)
  assert.match(source, /<main[ >]/)
  assert.match(page.headers.get('cache-control'), /private, no-store/)
  const nonce = page.headers.get('content-security-policy')?.match(/'nonce-([^']+)'/)?.[1]
  assert(nonce && source.includes('<script nonce="' + nonce + '"'))
  const client = Array.from(
    source.matchAll(/(?:href|src)="(\/community-assets\/[^"]+\.(?:js|css))"/g),
    match => match[1],
  )
  for (const ext of ['.js', '.css'])
    assert(
      client.some(path => path.endsWith(ext)),
      'Missing ' + ext + ' in Community',
    )
  for (const path of new Set(client)) {
    const response = await check(path)
    assert.match(response.headers.get('content-type'), path.endsWith('.js') ? /javascript/ : /text\/css/)
    await response.body.cancel()
  }
  const navigation = await check('/new?topic=maps', 200, {Accept: 'application/vnd.slug.community+json'})
  assert.match(navigation.headers.get('cache-control'), /private, no-store/)
  assert.match(navigation.headers.get('vary'), /Accept/i)
  const boot = await navigation.json()
  assert(client.includes(boot.version))
  assert.equal(boot.page.view, 'new')
  assert.equal(boot.page.props.topic, 'maps')
  assert.equal(boot.page.props.session.viewer, null)
  await check('/missing', 404)

  const thread = await check('/thread/')
  assert.match(thread.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  const html = await thread.text()
  const assets = Array.from(html.matchAll(/(?:href|src)="(\/assets\/[^"]+\.(?:js|css))"/g), match => match[1])
  for (const ext of ['.js', '.css'])
    assert(
      assets.some(path => path.endsWith(ext)),
      'Missing ' + ext + ' in thread',
    )
  for (const path of new Set(assets)) {
    const response = await check(path)
    assert.match(response.headers.get('content-type'), path.endsWith('.js') ? /javascript/ : /text\/css/)
    assert.match(response.headers.get('cache-control'), /immutable/)
    await response.body.cancel()
  }

  const missing = await check('/assets/missing-AbCd1234.js', 404)
  assert.match(missing.headers.get('cache-control'), /no-store/)
  const embed = await check(
    '/thread/?embed=1&owner=author&repo=journal&article=https%3A%2F%2Fauthor.github.io%2Fjournal%2Fposts%2Fnote',
  )
  assert.match(embed.headers.get('content-security-policy'), /frame-ancestors https:\/\/author\.github\.io$/)

  for (const headers of [{}, {cookie: 'slug=expired-test-session'}]) {
    const viewer = await check('/api/viewer', 200, headers)
    assert.match(viewer.headers.get('cache-control'), /no-store/)
    assert.deepEqual(await viewer.json(), {viewer: null, moderator: false, demo: false})
  }
  await check('/auth/viewer', 404)
  await check('/auth/pages', 404)
  await check('/api/thread', 400)

  // Inspect the redirect without contacting GitHub or completing OAuth.
  const login = await check('/auth/login?community=1&bookmarks=1', 302)
  const target = new URL(login.headers.get('location'))
  assert.equal(target.origin + target.pathname, 'https://github.com/login/oauth/authorize')
  assert.equal(target.searchParams.get('redirect_uri'), origin + '/auth/callback')
  assert.match(login.headers.get('set-cookie'), /^slug-oauth=.*HttpOnly/)
  console.log('Community and Comments production Worker checks passed.')
}

const temp = await mkdtemp(join(tmpdir(), 'slug-workers-'))
const local = ['--local', '--persist-to', temp]
const env = {...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG: 'warn', WRANGLER_HIDE_BANNER: 'true'}
try {
  const directory = resolve('../comments/worker')
  const config = join(directory, 'wrangler.jsonc')
  const {rawConfig: comments} = experimental_readRawConfig({config})
  // A production custom domain makes local Wrangler rewrite the incoming host.
  delete comments.routes
  comments.main = resolve(directory, comments.main)
  comments.assets.directory = resolve(directory, comments.assets.directory)
  comments.vars = {COMMUNITY_ORIGIN: origin, SESSION_KEY: randomBytes(32).toString('base64'), GITHUB_CLIENT_ID: 'local'}
  const loopback = join(temp, 'comments.json')
  await writeFile(loopback, JSON.stringify(comments))
  execFileSync('wrangler', ['d1', 'migrations', 'apply', 'DB', '-c', config, ...local, '--force'], {env})

  const configs = ['-c', 'dist/server/wrangler.json', '-c', loopback]
  const address = ['--ip', host, '--port', String(port), '--inspector-port', '0']
  const server = spawn('wrangler', ['dev', ...configs, ...local, ...address], {
    env,
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  })
  const exited = once(server, 'exit')
  try {
    const ready = once(server, 'message', {signal: AbortSignal.timeout(30000)})
    const [message] = await Promise.race([ready, exited])
    assert.equal(JSON.parse(message)?.event, 'DEV_SERVER_READY', 'Wrangler failed to start')
    await smokeTest()
  } finally {
    server.kill()
    await exited
  }
} finally {
  await rm(temp, {recursive: true, force: true})
}
