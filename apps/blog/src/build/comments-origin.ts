import { parsePagesBaseUrl } from '@slug/contract'
import { isIP } from 'node:net'

export const DEFAULT_COMMENTS_ORIGIN = 'https://comments.slug.md'

export function resolveCommentsOrigin(raw = '', allowLoopback = false): string {
  const {hostname} = URL.parse(raw) ?? {hostname: ''}
  const host = hostname.toLowerCase().replace(/\.$/, '')
  const loopback = host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' ||
    (isIP(host) === 4 && host.startsWith('127.'))
  const local = allowLoopback && loopback
  const parsed = parsePagesBaseUrl(raw, {
    allowHttp: local, allowLocalOrIp: local, allowNonStandardPort: local,
  })
  if (!parsed.ok || parsed.value.encodedBasePath || (loopback && !allowLoopback)) {
    const expected = allowLoopback ? 'a public HTTPS origin or a loopback HTTP(S) origin' : 'a public HTTPS origin'
    throw new Error(`SLUG_COMMENTS_ORIGIN must be ${expected}`)
  }
  return parsed.value.origin
}
