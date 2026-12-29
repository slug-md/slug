// From the workspace root: pnpm exec tsx apps/community/scripts/bench-sync.ts [--background | --notify] [--v2] 100 1000 10000
// Emits NDJSON per pass. Fixture generation, migrations and progress probes are outside the timer.
import assert from 'node:assert/strict'
import {createHash, generateKeyPairSync} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import type {D1Database, D1PreparedStatement, D1Result} from '@cloudflare/workers-types'
import {getPlatformProxy} from 'wrangler'
import * as contract from '@slug/contract'
import comments from '../../comments/worker'
import {resetAppCache} from '../../comments/worker/github'
import {migrate} from '../test/database'
import {deploymentIssuer} from '../test/deployment-issuer'
import {notifyDeployment} from '../worker/deployments'
import type {Env} from '../worker'
import {manageBlogs, refreshDue} from '../worker/blogs'

const origin = 'https://community.example'
const viewer = {id: 12, login: 'writer'}
const owner = viewer.login
const repo = 'journal'
const repoId = 37
const baseUrl = 'https://writer.github.io/journal'

// --notify uses a signed Pages notification for the edit instead of an hourly poll.
const issuer = process.argv.includes('--notify') ? deploymentIssuer(origin) : null
const background = !!issuer || process.argv.includes('--background')
const usePublication = process.argv.includes('--v2')
const serializePublication = Reflect.get(contract, 'serializeCommunityPublication')
if (usePublication) assert(typeof serializePublication === 'function', 'This checkout only supports v1')

function hash(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

function metrics() {
  return {
    ms: 0,
    ticks: 0,
    notifications: 0,
    notificationMs: 0,
    notificationWrites: 0,
    keyReads: 0,
    writes: 0,
    verifications: 0,
    installation: 0,
    tokens: 0,
    repository: 0,
    pages: 0,
    manifestReads: 0,
    shardReads: 0,
    metadataBytes: 0,
    bodies: 0,
  }
}
type Metrics = ReturnType<typeof metrics>

// Miniflare includes index and trigger writes in statement metadata. Unwrap
// instrumented statements before passing them to D1's native batch method.
function countWrites(db: D1Database, record: (n: number) => void) {
  const raw = new WeakMap<D1PreparedStatement, D1PreparedStatement>()
  function tally<T>(r: D1Result<T>) {
    record(r.meta.rows_written)
    return r
  }
  function wrap(statement: D1PreparedStatement): D1PreparedStatement {
    const result = {
      bind: (...args: unknown[]) => wrap(statement.bind(...args)),
      run: async <T>() => tally(await statement.run<T>()),
      all: async <T>() => tally(await statement.all<T>()),
      first: statement.first.bind(statement),
      raw: statement.raw.bind(statement),
    }
    raw.set(result, statement)
    return result
  }
  return {
    prepare: (query: string) => wrap(db.prepare(query)),
    batch: async <T>(statements: D1PreparedStatement[]) =>
      (await db.batch<T>(statements.map(statement => raw.get(statement)!))).map(tally<T>),
  } as D1Database
}

function publication(n: number) {
  const files = new Map<string, string>()
  function post(i: number, edited = false) {
    const canonicalUrl = baseUrl + '/posts/' + i
    const title = 'Test post ' + i + (edited ? ' edited' : '')
    const publishedAt = '2025-12-01T00:00:00.000Z'
    const body = contract.serializeCommunityBody({
      version: 1,
      canonicalUrl,
      lang: 'en',
      html: '<h1>' + title + '</h1><p>Import test</p>',
      tags: ['field', 'notes'],
      toc: [],
      readingTime: 1,
      modifiedAt: publishedAt,
    })
    const bodyHash = hash(body)
    files.set(baseUrl + '/' + contract.communityArticlePath(bodyHash), body)
    return {canonicalUrl, title, publishedAt, description: 'A short excerpt', topics: ['field', 'notes'], bodyHash}
  }
  const articles = Array.from({length: n}, (_, i) => post(i))
  function publish() {
    const source: contract.CommunityManifest = {version: 1, owner, repo, baseUrl, articles}
    function emit(file: string, json: string) {
      files.set(baseUrl + '/' + file, json)
    }
    const manifest: string = usePublication
      ? serializePublication(source, hash, emit)
      : contract.serializeCommunityManifest(source)
    emit(contract.COMMUNITY_MANIFEST, manifest)
    return Buffer.byteLength(manifest)
  }
  return {
    files,
    publish,
    edit() {
      articles[0] = post(0, true)
      articles.push(post(n))
      return publish()
    },
  }
}

async function measure(n: number) {
  const proxy = await getPlatformProxy<Env>({
    configPath: fileURLToPath(new URL('../worker/wrangler.jsonc', import.meta.url)),
    persist: false,
  })
  const originalFetch = globalThis.fetch
  resetAppCache()
  try {
    const {DB: db} = proxy.env
    await migrate(db)
    const {files, publish, edit} = publication(n)
    const commentsEnv = {
      COMMUNITY_ORIGIN: origin,
      GITHUB_APP_ID: '42',
      GITHUB_PRIVATE_KEY: generateKeyPairSync('rsa', {modulusLength: 2048})
        .privateKey.export({type: 'pkcs8', format: 'pem'})
        .toString(),
      GITHUB_CLIENT_ID: 'fixture',
      GITHUB_CLIENT_SECRET: 'fixture',
      SESSION_KEY: '',
      DB: db,
      ASSETS: proxy.env.ASSETS,
    }
    let stats = metrics()
    // Count Octokit's real outgoing requests at the mocked HTTP boundary.
    globalThis.fetch = async (url, init) => {
      const request = new Request(url, init)
      const target = new URL(request.url)
      if (issuer && target.href === issuer.url) {
        assert.equal(request.method, 'GET')
        assert(!request.headers.has('authorization'))
        stats.keyReads++
        return Response.json(issuer.jwks)
      }
      assert.equal(target.origin, 'https://api.github.com')
      switch (request.method + ' ' + target.pathname) {
        case 'GET /repos/writer/journal/installation':
          stats.installation++
          return Response.json({id: 38})
        case 'POST /app/installations/38/access_tokens':
          stats.tokens++
          return Response.json({
            token: 'ghs_fixture',
            permissions: {pages: 'read'},
            expires_at: new Date(Date.now() + 3600000).toISOString(),
          })
        case 'GET /repos/writer/journal':
          stats.repository++
          return Response.json({
            id: repoId,
            name: repo,
            owner: {...viewer, type: 'User'},
            private: false,
            has_pages: true,
            has_discussions: false,
          })
        case 'GET /repos/writer/journal/pages':
          stats.pages++
          return Response.json({public: true, html_url: baseUrl + '/'})
        default:
          throw new Error('Unexpected URL ' + request.url)
      }
    }
    const env: Env = {
      DB: countWrites(db, n => {
        stats.writes += n
      }),
      ASSETS: proxy.env.ASSETS,
      DEPLOYMENT_ORIGIN: origin,
      ARTICLES: proxy.env.ARTICLES,
      COMMENTS: {
        async fetch(request) {
          assert.equal(new URL(request.url).pathname, '/auth/pages')
          stats.verifications++
          const response = await comments.fetch(request, commentsEnv)
          if (!response.ok) throw new Error(await response.text())
          return response
        },
      },
      PAGES: {
        async fetch(request) {
          const text = files.get(request.url)
          assert(text, request.url)
          if (request.url.startsWith(baseUrl + '/' + contract.COMMUNITY_ARTICLES_DIR + '/')) stats.bodies++
          else {
            if (request.url.endsWith('/' + contract.COMMUNITY_MANIFEST)) stats.manifestReads++
            else stats.shardReads++
            stats.metadataBytes += Buffer.byteLength(text)
          }
          return new Response(text, {headers: {'Content-Type': 'application/json'}})
        },
      },
    }
    async function phase(name: string, expected: number, manifestBytes: number) {
      const total = metrics()
      let copied = name === 'initial' ? 0 : n
      // Skip the hourly wait only between completed phases. Use the raw
      // binding so this fixture update never contributes to measured writes.
      const token = issuer && name === 'edit-and-add' ? await issuer.issue() : null
      if (background && !token && name !== 'initial') {
        await db.prepare('UPDATE blog_sources SET next_check=0 WHERE repo_id=?').bind(repoId).run()
      }
      for (let pass = 1; pass <= expected + 1; pass++) {
        stats = metrics()
        const start = performance.now()
        if (token && pass === 1) {
          await notifyDeployment(
            new Request(origin + '/api/deployments', {
              method: 'POST',
              headers: {Authorization: 'Bearer ' + token},
            }),
            env,
          )
          stats.notifications++
          stats.notificationMs = performance.now() - start
          stats.notificationWrites = stats.writes
          assert(stats.notificationWrites > 0)
          assert.equal(stats.verifications, 0)
        }
        if (pass === 1 && name === 'initial') {
          await manageBlogs(env, origin, viewer, {action: 'connect', repo})
        } else if (background) {
          stats.ticks++
          await refreshDue(env)
        } else {
          await manageBlogs(env, origin, viewer, {action: 'sync', repoId})
        }
        stats.ms = performance.now() - start
        const snapshot = await db
          .prepare('SELECT count(*) AS metadata, count(body_key) AS copied FROM blog_articles')
          .first<{metadata: number; copied: number}>()
        assert(snapshot)
        assert(snapshot.metadata <= expected)
        // refreshDue handles failures internally. Reject idle ticks and make
        // sure the unchanged phase really checked the publication.
        if (name === 'unchanged') assert(stats.manifestReads > 0 && stats.bodies === 0)
        else assert(snapshot.copied > copied, 'No import progress during ' + name + ' pass ' + pass)
        copied = snapshot.copied
        for (const k of Object.keys(stats) as (keyof Metrics)[]) total[k] += stats[k]
        console.log(JSON.stringify({n, name, background, manifestBytes, pass, ...snapshot, ...stats}))
        if (snapshot.copied === expected) {
          assert.equal(total.bodies, name === 'initial' ? n : name === 'unchanged' ? 0 : 2)
          console.log(JSON.stringify({n, name, background, manifestBytes, passes: pass, total}))
          return
        }
      }
      throw new Error('Sync did not complete')
    }
    const bytes = publish()
    await phase('initial', n, bytes)
    await phase('unchanged', n, bytes)
    await phase('edit-and-add', n + 1, edit())
    assert.equal(
      await db
        .prepare('SELECT title FROM blog_articles WHERE canonical_url=?')
        .bind(baseUrl + '/posts/0')
        .first('title'),
      'Test post 0 edited',
    )
  } finally {
    globalThis.fetch = originalFetch
    resetAppCache()
    await proxy.dispose()
  }
}
for (const input of process.argv
  .slice(2)
  .filter(input => input !== '--v2' && input !== '--background' && input !== '--notify')) {
  const size = Number(input)
  assert(Number.isSafeInteger(size) && size > 0)
  await measure(size)
}
