import {Octokit} from '@octokit/core'
import {HttpError} from './runtime'

// Keep retries local to one invocation. Never replay mutations or wait out a rate limit.
export const WorkerOctokit = Octokit.plugin(client => {
  client.hook.wrap('request', async (request, options) => {
    const read =
      options.method === 'GET' ||
      (options.url === '/graphql' && typeof options.query === 'string' && /^query\b/.test(options.query))
    try {
      return await request(options)
    } catch (error) {
      if (
        !read ||
        !(error instanceof Error) ||
        !('status' in error) ||
        ![502, 503, 504].includes(Number(error.status)) ||
        githubBackoff(error)
      )
        throw error
      return request(options)
    }
  })
}).defaults({userAgent: 'slug-comments'})

// REST errors carry response.headers. GraphQL can report a limit with HTTP 200.
export function githubBackoff(error: unknown) {
  if (!error || typeof error !== 'object' || error instanceof HttpError) return
  type Headers = Record<string, string | undefined>
  const e = error as {
    status?: number
    message?: string
    headers?: Headers
    response?: {headers?: Headers}
    errors?: {type?: string; message?: string}[]
  }
  const headers = e.headers ?? e.response?.headers
  const limited = /rate limit|abuse detection/i
  const exhausted = headers?.['x-ratelimit-remaining'] === '0'
  const retry = headers?.['retry-after']
  const graphql =
    Array.isArray(e.errors) && e.errors.some(item => item?.type === 'RATE_LIMITED' || limited.test(item?.message ?? ''))
  const rest = e.status === 429 || (e.status === 403 && (exhausted || retry || limited.test(e.message ?? '')))
  const unavailable = e.status === 503 && retry
  if (!graphql && !rest && !unavailable) return

  const delay = Number(retry)
  const reset = exhausted ? Number(headers?.['x-ratelimit-reset']) - Date.now() / 1000 : 0
  const seconds = Math.max(Number.isFinite(delay) ? delay : 0, Number.isFinite(reset) ? reset : 0, 0)
  return {status: unavailable ? 503 : 429, seconds: Math.ceil(seconds) || 60}
}
