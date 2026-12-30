// Private service binding. Only the producer's own trace is retained.
import type {D1Database, TraceItem} from '@cloudflare/workers-types'
import {verifyFixture} from './verification'

export default {
  fetch(request: Request) {
    return verifyFixture(request)
  },
  async tail(events: TraceItem[], env: {DB: D1Database}) {
    for (const trace of events) {
      const event = trace.event
      if (!/^slug-community-staging(?:-t[23])?$/.test(trace.scriptName ?? '') || !event || !('request' in event))
        continue
      if (event.request.method !== 'POST' || event.response?.status !== 200) continue
      const path = new URL(event.request.url).pathname
      if (!/^\/__bench\/[a-z]+\/\d+\/[a-f0-9]{16}$/.test(path)) continue
      await env.DB.prepare('INSERT OR IGNORE INTO staging_cpu VALUES (?,?,?,?)')
        .bind(path, trace.cpuTime, trace.wallTime, trace.outcome)
        .run()
    }
  },
}
