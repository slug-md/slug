import {serializeCommentsManifest} from '@slug/contract'
import type {ArticleRecord, ArticleTranslation, PublicationModel} from './types'

// The language tabs follow the author's locale. Publication order must be
// independent of that locale, including when two versions have identical dates.
function oldestFirst(a: ArticleRecord, b: ArticleRecord): number {
  const time = Date.parse(a.publishedAt) - Date.parse(b.publishedAt)
  return time || (a.encodedPath < b.encodedPath ? -1 : a.encodedPath > b.encodedPath ? 1 : 0)
}

export function linkPostVersions(articles: ArticleRecord[], groups: Iterable<ArticleTranslation[]>) {
  const byUrl = new Map(articles.map(post => [post.canonicalUrl, post]))
  for (const group of groups) {
    // A group can include undated pages. Only posts contribute publishing events.
    const posts = group.flatMap(version => byUrl.get(version.canonicalUrl) ?? []).sort(oldestFirst)
    const original = posts[0]
    if (!original) continue
    const thread = posts.find(post => post.comments)
    for (const post of posts) {
      if (post !== original) post.translationOf = original.canonicalUrl
      if (post.comments && thread && post !== thread) {
        const {canonicalUrl, discussionTitle, title, description} = thread
        post.sharedDiscussion = {canonicalUrl, discussionTitle, title, description}
      }
    }
  }
}

function postKey(post: ArticleRecord) {
  return post.translationOf ?? post.canonicalUrl
}

export function countPosts(posts: ArticleRecord[]) {
  return new Set(posts.map(postKey)).size
}

/** Preserve the compiler's newest-first order, using the first publication in each section. */
export function archiveGroups(posts: ArticleRecord[]) {
  const groups = Object.groupBy(posts, postKey)
  for (const versions of Object.values(groups)) versions?.sort(oldestFirst)
  return posts.flatMap(post => {
    const versions = groups[postKey(post)] ?? []
    return post === versions[0] ? [{post, versions}] : []
  })
}

export function commentsManifest(model: PublicationModel) {
  // The Worker only needs to authorize creation at the shared destination.
  return serializeCommentsManifest(model.articles.filter(post => !post.sharedDiscussion), model.site.discussionCategory)
}
