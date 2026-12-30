// Private service binding. Only the producer's own trace is retained.
import type {D1Database, TraceItem} from '@cloudflare/workers-types'
import {verifyFixture} from './verification'

function benchmarkPath(trace: TraceItem) {
  const {event, scriptName} = trace
  if (
    !event ||
    !scriptName ||
    !/^slug-community-staging(?:-x(?:shared10|shared25|shared50|limited25|limited50|steady50|hot|single10|faults)|-t[23]|-q[1-6]|-s(?:10|25|50)(?:-t[23])?|-m[do][124]-(?:10|25|50)(?:-t[23])?)?$/.test(
      scriptName,
    )
  )
    return
  if ('request' in event) {
    if (event.request.method !== 'POST' || event.response?.status !== 200) return
    const path = new URL(event.request.url).pathname
    if (/^\/__mix\/(connect|tick|probeSync|probeConnect)\/\d{1,6}\/[a-f0-9]{16}$/.test(path)) return path
    if (/^\/__sustain\/start\/\d{1,2}\/[1-5]\/[a-f0-9]{16}$/.test(path)) return path
    if (/^\/__bench\/(?:warm|connect|tick|poll|edit|media|cached)\/\d+\/[a-f0-9]{16}$/.test(path)) return path
  } else if ('queue' in event && event.queue === scriptName + '-imports' && [1, 2].includes(event.batchSize)) {
    for (const log of trace.logs) {
      const value = Array.isArray(log.message) ? log.message[0] : log.message
      if (typeof value === 'string' && /^\/__mix\/consumer\/[a-f0-9]{16}$/.test(value)) return value
      if (typeof value === 'string' && /^\/__sustain\/consumer\/[a-f0-9]{16}$/.test(value)) return value
      if (typeof value === 'string' && /^\/__bench\/consumer\/(?:100|1000|10000)\/[a-f0-9]{16}$/.test(value))
        return value
    }
  }
}

export default {
  fetch(request: Request) {
    return verifyFixture(request)
  },
  async tail(events: TraceItem[], env: {DB: D1Database}) {
    for (const trace of events) {
      const path = benchmarkPath(trace)
      if (!path) continue
      await env.DB.prepare('INSERT OR IGNORE INTO staging_cpu VALUES (?,?,?,?)')
        .bind(path, trace.cpuTime, trace.wallTime, trace.outcome)
        .run()
    }
  },
}
