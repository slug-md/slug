// Use identical posts, body hashes and edits in the local and staging benchmarks.
import {createHash} from 'node:crypto'
import * as contract from '@slug/contract'

type Site = Pick<contract.CommunityManifest, 'owner' | 'repo' | 'baseUrl'>

function hash(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

export function fixturePublication(n: number, {owner, repo, baseUrl}: Site, multipart: boolean) {
  const files = new Map<string, string>()
  function post(i: number, edited = false) {
    const canonicalUrl = baseUrl + '/posts/' + i
    const title = 'Test post ' + i + (edited ? ' edited' : '')
    const publishedAt = '2025-12-01T00:00:00.000Z'
    const body = contract.serializeCommunityBody({
      version: 1,
      canonicalUrl,
      lang: 'en',
      html: '<h1>' + title + '</h1><p>Import test</p>',
      tags: ['field', 'notes'],
      toc: [],
      readingTime: 1,
      modifiedAt: publishedAt,
    })
    const bodyHash = hash(body)
    files.set(baseUrl + '/' + contract.communityArticlePath(bodyHash), body)
    return {canonicalUrl, title, publishedAt, description: 'A short excerpt', topics: ['field', 'notes'], bodyHash}
  }
  const articles = Array.from({length: n}, (_, i) => post(i))
  function publish() {
    const source: contract.CommunityManifest = {version: 1, owner, repo, baseUrl, articles}
    function emit(file: string, json: string) {
      files.set(baseUrl + '/' + file, json)
    }
    const manifest = multipart
      ? contract.serializeCommunityPublication(source, hash, emit)
      : contract.serializeCommunityManifest(source)
    emit(contract.COMMUNITY_MANIFEST, manifest)
    return manifest
  }
  return {
    files,
    publish,
    edit() {
      articles[0] = post(0, true)
      articles.push(post(n))
      return publish()
    },
  }
}
