import {COMMUNITY_MANIFEST} from '@slug/contract'
import {fixturePublication} from '../scripts/fixture-publication'

// Six possible repositories. Retain only serialized files and the two roots,
// so the temporary parsed article arrays can be reclaimed after generation.
const archives = new Map<string, ReturnType<typeof generate>>()

function generate(owner: string, repo: string, baseUrl: string, count: number) {
  const {files, publish, edit} = fixturePublication(count, {owner, repo, baseUrl}, true)
  const original = publish()
  const edited = edit()
  files.delete(baseUrl + '/' + COMMUNITY_MANIFEST)
  return {files, original, edited}
}

export function pages(request: Request, edited: boolean): Response {
  const match = /^https:\/\/(writer[12])\.example\/(posts(100|1000|10000))\/(.+)$/.exec(request.url)
  if (request.method !== 'GET' || !match) return new Response(null, {status: 404})
  const [, owner, repo, size, file] = match
  const baseUrl = 'https://' + owner + '.example/' + repo
  const cached = archives.get(baseUrl)
  const archive = cached ?? generate(owner, repo, baseUrl, Number(size))
  if (!cached) archives.set(baseUrl, archive)

  // Only the manifest changes in place. Parts and bodies have immutable paths.
  const text =
    file === COMMUNITY_MANIFEST ? (edited ? archive.edited : archive.original) : archive.files.get(request.url)
  if (!text) return new Response(null, {status: 404})
  return new Response(text, {
    headers: {'Content-Type': 'application/json', 'X-Fixture-Generated': cached ? '0' : '1'},
  })
}
