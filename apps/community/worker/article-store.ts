import type {R2Bucket} from '@cloudflare/workers-types'
import type {CommunityBody} from '@slug/contract'

const maxBytes = 512 * 1024
const maxBodies = 32
const encoder = new TextEncoder()

interface Copy {
  id: string
  json: string
  media: boolean
}

// D1 references are logical article keys. The full key also namespaces the
// image cache, even when the JSON itself shares an R2 object with other posts.
function member(key: string) {
  const match = /^(.+\.pack)#(\d+):(\d+)(?:\.media)?$/.exec(key)
  if (!match) return null
  return {object: match[1], offset: Number(match[2]), length: Number(match[3])}
}

export async function getStoredBody(bucket: R2Bucket, key: string) {
  const part = member(key)
  const object = part
    ? await bucket.get(part.object, {range: {offset: part.offset, length: part.length}})
    : await bucket.get(key)
  if (!object) return null
  // A request that passed the D1 access check just before withdrawal can
  // receive a scrubbed range. Treat it like a deleted single object.
  try {
    return await object.json<CommunityBody>()
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
}

export async function putSingle(bucket: R2Bucket, prefix: string, copy: Copy) {
  const key = prefix + copy.id + '.json' + (copy.media ? '.media' : '')
  await bucket.put(key, copy.json)
  return key
}

// Append sanitized JSON only. Offsets must count UTF-8 bytes, not JS code
// units. Only one bounded group is held per source, even during long imports.
export function articleWriter(bucket: R2Bucket, prefix: string, keys: Map<string, string>) {
  let group: {copy: Copy; data: Uint8Array}[] = []
  let size = 0
  let index = 0

  async function flush() {
    if (!group.length) return
    if (group.length === 1) {
      const {copy} = group[0]
      keys.set(copy.id, await putSingle(bucket, prefix, copy))
    } else {
      const object = prefix + index++ + '.pack'
      const bytes = new Uint8Array(size)
      let offset = 0
      for (const {copy, data} of group) {
        bytes.set(data, offset)
        keys.set(copy.id, object + '#' + offset + ':' + data.length + (copy.media ? '.media' : ''))
        offset += data.length
      }
      await bucket.put(object, bytes)
    }
    group = []
    size = 0
  }

  async function append(copy: Copy) {
    const data = copy.json.length <= maxBytes ? encoder.encode(copy.json) : null
    if (!data || data.length > maxBytes) {
      keys.set(copy.id, await putSingle(bucket, prefix, copy))
      return
    }
    if (size + data.length > maxBytes || group.length === maxBodies) await flush()
    group.push({copy, data})
    size += data.length
  }
  return {append, flush}
}

// Cleanup runs before imports. Bound the number of concurrent R2 requests
// and wait for every in-flight operation even if one of its peers fails.
async function cleanupGroups<T>(items: T[], work: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += 4) {
    const results = await Promise.allSettled(items.slice(i, i + 4).map(work))
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }
}

// D1's existing triggers enqueue one logical key per released article. Keys
// never get reused. Erase just those ranges, preserving the other offsets.
// A concurrent collector may only clear bytes. Match the ETag so a stale
// writer can never restore a removed range, even after the last deletion.
export async function releaseArticleObjects(bucket: R2Bucket, markers: string[]) {
  // A trailing slash identifies an abandoned upload. A .media marker
  // releases the images for just that revision, even if its body is packed.
  const retry = new Set<string>()
  const prefixes = markers.filter(key => key.endsWith('/') || key.endsWith('.media'))
  await cleanupGroups(prefixes, async key => {
    const prefix = key.endsWith('/') ? key : key + '/'
    const batch = await bucket.list({prefix, limit: 256})
    if (batch.objects.length) await bucket.delete(batch.objects.map(object => object.key))
    if (batch.truncated) retry.add(key)
  })
  const keys = markers.filter(key => !retry.has(key))
  const objects: string[] = []
  const packs = new Map<string, {offset: number; length: number}[]>()
  for (const key of keys) {
    const part = member(key)
    if (!part) {
      if (!key.endsWith('/')) objects.push(key)
      continue
    }
    const ranges = packs.get(part.object) ?? []
    ranges.push(part)
    packs.set(part.object, ranges)
  }
  await cleanupGroups([...packs], async ([key, ranges]) => {
    const object = await bucket.get(key)
    if (!object) return
    const bytes = new Uint8Array(await object.arrayBuffer())
    let changed = false
    for (const {offset, length} of ranges) {
      if (!length || offset + length > bytes.length) throw Error('Invalid stored article range')
      // An intact JSON object starts with "{". A previous attempt may have
      // cleared this range but failed before acknowledging the D1 markers.
      if (bytes[offset] === 0) continue
      bytes.fill(0, offset, offset + length)
      changed = true
    }
    if (!bytes.some(byte => byte !== 0)) objects.push(key)
    else if (changed && !(await bucket.put(key, bytes, {onlyIf: {etagMatches: object.etag}})))
      throw Error('Article cleanup raced another collector')
  })
  if (objects.length) await bucket.delete(objects)
  return keys
}
