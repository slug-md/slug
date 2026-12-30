import {createHash} from 'node:crypto'
import {
  COMMUNITY_MANIFEST,
  communityArticlePath,
  serializeCommunityBody,
  serializeCommunityPublication,
  type CommunityBody,
  type CommunityManifest,
} from '@slug/contract'
import {content} from './content'
import {images, imageResponse} from './media'
import {mixedSite} from './mix'

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

// Render Markdown offline. Only retain manifest files and a digest-to-post
// lookup. Holding 20,000 complete posts would exceed one isolate's heap.
export function sourcePost(i: number, baseUrl: string, edited = false) {
  const {title, description, html, toc, readingTime} = content(i)
  const canonicalUrl = baseUrl + '/posts/' + i
  const publishedAt = new Date(Date.UTC(2025, 11, 1) - i * 3600000).toISOString()
  const topics = ['field', 'notes']
  const media = images(i, baseUrl)
  const illustrations = media
    .map(
      ({url}, index) =>
        '<figure><img src="' +
        url +
        '" alt="Contour map ' +
        (index + 1) +
        '"><figcaption>Elevation along the towpath</figcaption></figure>',
    )
    .join('')
  const body: CommunityBody = {
    version: 1,
    canonicalUrl,
    lang: 'en',
    html: html + illustrations + (edited ? '<p>Update: The eastern towpath has reopened.</p>' : ''),
    tags: topics,
    toc,
    readingTime,
    modifiedAt: edited ? '2025-12-02T00:00:00.000Z' : publishedAt,
    ...(media.length ? {images: media} : {}),
  }
  return {metadata: {title: title + (edited ? ' (updated)' : ''), description, publishedAt, topics, canonicalUrl}, body}
}

function generate(owner: string, repo: string, baseUrl: string, size: number) {
  const files = new Map<string, string>()
  const bodies = new Map<string, number>()
  function post(i: number, edited = false) {
    const {metadata, body} = sourcePost(i, baseUrl, edited)
    const bodyHash = sha256(serializeCommunityBody(body))
    bodies.set(communityArticlePath(bodyHash), edited ? -1 : i)
    return {...metadata, bodyHash}
  }
  const manifest: CommunityManifest = {
    version: 1,
    owner,
    repo,
    baseUrl,
    articles: Array.from({length: size}, (_, i) => post(i)),
  }
  const publish = () => serializeCommunityPublication(manifest, sha256, (name, json) => files.set(name, json))
  const original = publish()
  if (!repo.startsWith('posts')) return {size, files, bodies, original, edited: original}
  manifest.articles[0] = post(0, true)
  manifest.articles.push(post(size))
  const edited = publish()
  return {size, files, bodies, original, edited}
}
const archives = new Map<string, ReturnType<typeof generate>>()
const mixedArchives = new Map<string, ReturnType<typeof generate>>()
let residentPosts = 0

// A single isolate can see every mixed repository. Evict least recently
// used manifests before constructing a large new one.
function mixedArchive(owner: string, repo: string, baseUrl: string, size: number) {
  const previous = mixedArchives.get(baseUrl)
  if (previous) mixedArchives.delete(baseUrl)
  else {
    while (residentPosts + size > 20_000) {
      const [key, oldest] = mixedArchives.entries().next().value!
      mixedArchives.delete(key)
      residentPosts -= oldest.size
    }
  }
  const archive = previous ?? generate(owner, repo, baseUrl, size)
  if (!previous) residentPosts += size
  mixedArchives.set(baseUrl, archive)
  return {archive, cached: !!previous}
}

export function richPages(request: Request, edited: boolean, round = 1) {
  const match = /^https:\/\/(writer\d{1,3})\.example\/(stream|posts(100|1000|10000)|mix\w+)\/(.+)$/.exec(request.url)
  if (request.method !== 'GET' || !match) return new Response(null, {status: 404})
  const [, owner, repo, count, file] = match
  const mixed = mixedSite(owner, repo)
  const valid =
    mixed ||
    (repo === 'stream'
      ? /^writer(?:[1-9]|[1-4]\d|50)$/.test(owner) && Number.isInteger(round) && round >= 1 && round <= 5
      : count && /^writer[12]$/.test(owner))
  if (!valid) return new Response(null, {status: 404})
  if (file.startsWith('assets/')) return imageResponse(request) ?? new Response(null, {status: 404})
  const baseUrl = 'https://' + owner + '.example/' + repo
  // Replace the previous snapshot for each publisher. At most 50 × 500
  // stream entries stay resident, even if all clients share one isolate.
  const size = repo === 'stream' ? round * 100 : Number(count)
  const previous = archives.get(baseUrl)
  const {cached, archive} = mixed
    ? mixedArchive(owner, repo, baseUrl, mixed.size)
    : previous?.size === size
      ? {cached: true, archive: previous}
      : {cached: false, archive: generate(owner, repo, baseUrl, size)}
  if (!cached && !mixed) archives.set(baseUrl, archive)
  const index = archive.bodies.get(file)
  const text =
    index !== undefined
      ? serializeCommunityBody(sourcePost(Math.max(0, index), baseUrl, index === -1).body)
      : file === COMMUNITY_MANIFEST
        ? edited
          ? archive.edited
          : archive.original
        : archive.files.get(file)
  if (!text) return new Response(null, {status: 404})
  const bytes = new TextEncoder().encode(text)
  return new Response(bytes, {
    headers: {
      'Content-Type': 'application/json',
      'X-Fixture-Generated': cached ? '0' : '1',
      'X-Source-Bytes': String(bytes.byteLength),
    },
  })
}
