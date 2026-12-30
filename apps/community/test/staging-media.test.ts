import {createHash} from 'node:crypto'
import {inflateSync} from 'node:zlib'
import {parseCommunityBody} from '@slug/contract'
import {expect, it} from 'vitest'
import {imageResponse, images} from '../staging/media'

const base = 'https://writer1.example/posts100'

it('references one image per post on average with zero to three distinct maps', () => {
  const sets = Array.from({length: 100}, (_, i) => images(i, base))
  expect(sets.flat()).toHaveLength(100)
  expect(sets.slice(0, 10).map(items => items.length)).toEqual([1, 2, 0, 1, 0, 3, 1, 0, 2, 0])
  const attachments = sets[5]
  const body = parseCommunityBody({
    version: 1,
    canonicalUrl: base + '/posts/5',
    lang: 'en',
    html: attachments.map(item => '<img src="' + item.url + '">').join(''),
    readingTime: 1,
    tags: [],
    toc: [],
    modifiedAt: '2025-12-01T00:00:00.000Z',
    images: attachments,
  })
  expect(body.images).toEqual(attachments)
  expect(new Set(attachments.map(item => item.hash)).size).toBe(3)
})

it('serves complete PNG bytes at the declared image hashes on each fixture site only', async () => {
  for (const {url, hash} of images(5, 'https://writer2.example/posts10000')) {
    const response = imageResponse(new Request(url))
    expect(response?.headers.get('Content-Type')).toBe('image/png')
    const bytes = Buffer.from(await response!.arrayBuffer())
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(hash)
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    const width = bytes.readUInt32BE(16)
    const height = bytes.readUInt32BE(20)
    expect(width / height).toBe(16 / 9)
    const data = bytes.subarray(41, 41 + bytes.readUInt32BE(33))
    expect(inflateSync(data)).toHaveLength((1 + width * 3) * height)
    expect(imageResponse(new Request(url, {method: 'POST'}))).toBeUndefined()
    expect(imageResponse(new Request(url.replace('writer2', 'writer3')))).toBeUndefined()
    expect(imageResponse(new Request(url.replace(hash, '0'.repeat(64))))).toBeUndefined()
  }
})
