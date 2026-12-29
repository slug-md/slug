import {App} from '@octokit/app'
import {readThread, type Lifetime} from '../worker/github'
import {WorkerOctokit, githubBackoff} from '../worker/octokit'

let tokens = 0
let pending = false

// Hold the upstream response inside its original request while the test
// disconnects that caller and starts more reads in separate request contexts.
let callers = 0
let reads = 0
let waits = 0
let released = false
const publicReads: Parameters<typeof readThread>[2]['publicReads'] = new Map()
const installation = new WorkerOctokit({
  auth: 'ghs_test',
  request: {
    fetch: async () => {
      const upvoteCount = ++reads
      while (!released) await new Promise(resolve => setTimeout(resolve, 10))
      const node = {
        id: 'discussion',
        repository: {id: 'repo', isPrivate: false},
        comments: {nodes: [], pageInfo: {hasNextPage: false}},
        upvoteCount,
      }
      return Response.json({data: {node}})
    },
  },
})

export default {
  async fetch(req: Request, env: {KEY: string}, ctx: Lifetime) {
    const path = new URL(req.url).pathname
    if (path === '/pending') return Response.json(pending)
    if (path === '/release') {
      released = true
      return Response.json({reads, waits})
    }
    if (path === '/counts') return Response.json({callers, reads})
    if (path === '/thread') {
      callers++
      const thread = await readThread(installation, 'discussion', {
        client: installation,
        repositoryId: 'repo',
        publicReads,
        pageSizes: new Map(),
        ctx: {
          waitUntil(task) {
            waits++
            ctx.waitUntil(task)
          },
        },
      })
      return Response.json(thread)
    }
    let attempts = 0
    const Client = WorkerOctokit.defaults({
      request: {
        fetch: async (url: string) => {
          if (url.endsWith('/access_tokens')) {
            pending = true
            tokens++
            await new Promise(resolve => setTimeout(resolve, 250))
            pending = false
            return Response.json({
              token: 'ghs_test',
              permissions: {},
              expires_at: new Date(Date.now() + 3600000).toISOString(),
            })
          }
          attempts++
          await new Promise(resolve => setTimeout(resolve, 10))
          if (path === '/limited')
            return Response.json(
              {errors: [{type: 'RATE_LIMITED', message: 'limited'}]},
              {headers: {'retry-after': '17'}},
            )
          if (path === '/mutation' || path === '/query') return Response.json({message: 'unavailable'}, {status: 503})
          return Response.json({data: {ok: true}})
        },
      },
    })
    const client =
      path === '/installation'
        ? await new App({appId: 1, privateKey: env.KEY, Octokit: Client}).getInstallationOctokit(42)
        : new Client({auth: 'fake'})
    try {
      const data = await client.graphql(path === '/mutation' ? 'mutation { fake }' : 'query { fake }')
      return Response.json({data, attempts, tokens})
    } catch (error) {
      return Response.json({error: String(error), attempts, delay: githubBackoff(error)?.seconds})
    }
  },
}
