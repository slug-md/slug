import {describe, expect, it} from 'vitest'
import fixtures from '../fixtures/conformance-v1.json' with {type: 'json'}
import {
  buildArticleIdentity,
  decodePathSegmentStrict,
  encodePathSegment,
  isSafePublicOrigin,
  matchDiscussionTitle,
  normalizeDiscussionTitle,
  parseFrameChildMessage,
  parseFrameParentMessage,
  parseIncomingArticleUrl,
  parsePagesBaseUrl,
  stemFromMarkdownFilename,
} from '../src/index'

it('encodes RFC 3986 punctuation once and preserves astral characters and literal escapes', () => {
  const value = "😀!'()*%41"
  const encoded = encodePathSegment(value)
  expect(encoded).toBe('%F0%9F%98%80%21%27%28%29%2A%2541')
  expect(decodePathSegmentStrict(encoded)).toEqual({ok: true, value})
})

describe('conformance-v1: article identity vectors', () => {
  for (const vector of fixtures.articleIdentityVectors) {
    it(vector.name, () => {
      const stemResult = stemFromMarkdownFilename(vector.filename)
      expect(stemResult.ok).toBe(true)
      if (!stemResult.ok) return

      const identityResult = buildArticleIdentity({
        baseUrl: vector.baseUrl,
        stem: stemResult.value,
      })
      expect(identityResult.ok).toBe(true)
      if (!identityResult.ok) return

      expect(identityResult.value).toMatchObject(vector.expected)

      // Round-trip: parsing the generated canonicalUrl reproduces the identical ArticleIdentity.
      const parsed = parseIncomingArticleUrl(identityResult.value.canonicalUrl, vector.baseUrl)
      expect(parsed).toEqual(identityResult)
    })
  }
})

describe('conformance-v1: incoming valid article URL vectors', () => {
  for (const vector of fixtures.incomingValidVectors) {
    it(vector.name, () => {
      const result = parseIncomingArticleUrl(vector.incomingUrl, vector.pagesBaseUrl)
      expect(result.ok).toBe(true)
      if (!result.ok) return

      expect(result.value.canonicalUrl).toBe(vector.expectedCanonicalUrl)
      expect(result.value.decodedPath).toBe(vector.expectedDecodedPath)
      expect(result.value.discussionTitle).toBe(vector.expectedDecodedPath)
    })
  }
})

describe('conformance-v1: incoming rejected article URL vectors', () => {
  for (const vector of fixtures.incomingRejectedVectors) {
    it(vector.name, () => {
      const result = parseIncomingArticleUrl(vector.incomingUrl, vector.pagesBaseUrl)
      expect(result.ok).toBe(false)
      if (result.ok) return

      expect(result.error.code).toBe(vector.expectedErrorCode)
    })
  }
})

describe('conformance-v1: discussion title comparison vectors', () => {
  for (const vector of fixtures.discussionTitleMatchVectors) {
    it(vector.name, () => {
      expect(matchDiscussionTitle(vector.discussionTitle, vector.decodedPath)).toBe(vector.matches)
    })
  }

  it('preserves "/" when normalizing root slash', () => {
    expect(normalizeDiscussionTitle('/')).toBe('/')
  })
})

describe('Pages base URL & egress safety', () => {
  it('rejects localhost, IP literals, and Worker self-origin', () => {
    expect(isSafePublicOrigin('https://octo.github.io')).toBe(true)
    expect(isSafePublicOrigin('https://blog.example.com')).toBe(true)
    expect(isSafePublicOrigin('https://localhost')).toBe(false)
    expect(isSafePublicOrigin('https://sub.localhost')).toBe(false)
    expect(isSafePublicOrigin('https://127.0.0.1')).toBe(false)
    expect(isSafePublicOrigin('https://0x7f000001')).toBe(false)
    expect(isSafePublicOrigin('https://[::1]')).toBe(false)
    expect(isSafePublicOrigin('https://comments.example', 'https://comments.example')).toBe(false)
    expect(isSafePublicOrigin('http://octo.github.io')).toBe(false)
  })

  it('rejects query or fragment on Pages base URL', () => {
    const withQuery = parsePagesBaseUrl('https://octo.github.io/journal?x=1')
    expect(withQuery.ok).toBe(false)
    if (!withQuery.ok) expect(withQuery.error.code).toBe('UNEXPECTED_QUERY_OR_FRAGMENT')
  })

  it('supports local development overrides when explicitly opted in', () => {
    const parsed = parseIncomingArticleUrl('http://localhost:5173/posts/hello', 'http://localhost:5173', {
      allowHttp: true,
      allowNonStandardPort: true,
      allowLocalOrIp: true,
    })
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.value.canonicalUrl).toBe('http://localhost:5173/posts/hello')
      expect(parsed.value.decodedPath).toBe('/posts/hello')
    }
  })
})

describe('frame protocol v1 guards', () => {
  it('only accepts supported interface languages from a v1 parent', () => {
    const message = {v: 1, type: 'language', language: 'zh-Hant'}
    expect(parseFrameParentMessage(message)).toEqual(message)
    expect(parseFrameChildMessage(message)).toBeNull()
    expect(parseFrameParentMessage({...message, v: 2})).toBeNull()
    for (const language of ['zh-Hant-TW', 'constructor', '', null, ['fr']]) {
      expect(parseFrameParentMessage({...message, language})).toBeNull()
    }
  })

  it('validates ready, resize, and theme messages while ignoring invalid shapes', () => {
    expect(parseFrameChildMessage({v: 1, type: 'ready'})).toEqual({v: 1, type: 'ready'})
    expect(parseFrameChildMessage({v: 1, type: 'resize', height: 420.2})).toEqual({
      v: 1,
      type: 'resize',
      height: 421,
    })
    expect(parseFrameChildMessage({v: 1, type: 'resize', height: -5})).toBeNull()
    expect(parseFrameChildMessage({v: 1, type: 'resize', height: Number.NaN})).toBeNull()
    expect(parseFrameChildMessage({v: 2, type: 'ready'})).toBeNull()

    expect(parseFrameParentMessage({v: 1, type: 'theme', theme: 'dark'})).toEqual({
      v: 1,
      type: 'theme',
      theme: 'dark',
    })
    expect(parseFrameParentMessage({v: 1, type: 'theme', theme: 'auto'})).toBeNull()

    expect(
      parseFrameChildMessage({
        v: 1,
        type: 'metadata',
        discussion: {
          id: 'D_1',
          url: 'https://github.com/octo/journal/discussions/1',
          locked: false,
          commentCount: 5,
          replyCount: 2,
          reactionCount: 3,
          upvoteCount: 1,
        },
      }),
    ).toEqual({
      v: 1,
      type: 'metadata',
      discussion: {
        id: 'D_1',
        url: 'https://github.com/octo/journal/discussions/1',
        locked: false,
        commentCount: 5,
        replyCount: 2,
        reactionCount: 3,
        upvoteCount: 1,
      },
    })
    expect(
      parseFrameChildMessage({
        v: 1,
        type: 'metadata',
        discussion: {
          id: null,
          url: null,
          locked: false,
          commentCount: 0,
          replyCount: 0,
          reactionCount: 0,
          upvoteCount: 0,
        },
      }),
    ).not.toBeNull()
    expect(
      parseFrameChildMessage({
        v: 1,
        type: 'metadata',
        discussion: {
          id: 'D_1',
          url: 'javascript:alert(1)',
          locked: false,
          commentCount: 0,
          replyCount: 0,
          reactionCount: 0,
          upvoteCount: 0,
        },
      }),
    ).toBeNull()
    expect(
      parseFrameChildMessage({
        v: 1,
        type: 'metadata',
        discussion: {
          id: 'D_1',
          url: null,
          locked: false,
          commentCount: -1,
          replyCount: 0,
          reactionCount: 0,
          upvoteCount: 0,
        },
      }),
    ).toBeNull()
    expect(parseFrameChildMessage({v: 1, type: 'error', message: '  Failed to load  '})).toEqual({
      v: 1,
      type: 'error',
      message: 'Failed to load',
    })
    expect(parseFrameChildMessage({v: 1, type: 'error', message: '   '})).toBeNull()
  })
})
