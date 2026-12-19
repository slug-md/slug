import {App} from '@octokit/app'
import {WorkerOctokit, githubBackoff} from '../worker/octokit'

// Share only counters across requests. The test can disconnect the caller while
// its installation token is pending, without retaining request-owned streams.
let tokens = 0
let pending = false
export default {
  async fetch(req: Request, env: {KEY: string}) {
    const path = new URL(req.url).pathname
    if (path === '/pending') return Response.json(pending)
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
