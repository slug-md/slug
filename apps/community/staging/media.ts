import {createHash} from 'node:crypto'
import {crc32, deflateSync} from 'node:zlib'

// Generate three synthetic contour maps once per isolate. The benchmark can
// verify actual image bytes without fetching assets from a publisher.
function chunk(type: string, data: Uint8Array) {
  const part = Buffer.alloc(12 + data.length)
  part.writeUInt32BE(data.length)
  part.write(type, 4, 4, 'ascii')
  part.set(data, 8)
  part.writeUInt32BE(crc32(part.subarray(4, -4)), part.length - 4)
  return part
}

function mapTile(width: number, phase: number) {
  const height = (width * 9) / 16
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8, 2], 8) // RGB, 8 bits per channel
  const stride = 3 * width + 1
  const pixels = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const v = (y / height) * 7 + phase
    for (let x = 0; x < width; x++) {
      const u = (x / width) * 12
      const level = 128 + 47 * Math.sin(u + Math.sin(v)) + 40 * Math.cos(u / 2 - v) + 22 * Math.sin(3 * v + u)
      const offset = stride * y + 3 * x + 1
      const contour = level % 20 < 1.5 ? 0.7 : 1
      pixels[offset] = (level - 10) * contour
      pixels[offset + 1] = (62 + 0.6 * level) * contour
      pixels[offset + 2] = (148 - 0.35 * level) * contour
    }
  }
  const bytes = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ])
  const hash = createHash('sha256').update(bytes).digest('hex')
  return {hash, bytes}
}

const counts = [1, 2, 0, 1, 0, 3, 1, 0, 2, 0]
let cached: ReturnType<typeof mapTile>[] | undefined
function tiles() {
  return (cached ??= [384, 768, 1280].map(mapTile))
}

export function images(i: number, baseUrl: string) {
  return Array.from({length: counts[i % counts.length]}, (_, j) => {
    const {hash} = tiles()[(i + j) % 3]
    return {url: baseUrl + '/assets/' + hash + '.png', hash}
  })
}

export function imageResponse(request: Request) {
  if (request.method !== 'GET') return
  const match = /^https:\/\/writer[12]\.example\/posts(?:100|1000|10000)\/assets\/([a-f0-9]{64})\.png$/.exec(
    request.url,
  )
  if (!match) return
  const tile = tiles().find(item => item.hash === match[1])
  if (tile) return new Response(tile.bytes, {headers: {'Content-Type': 'image/png'}})
}
