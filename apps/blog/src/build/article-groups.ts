import {
  ARTICLE_ROUTE_SEGMENT,
  COMMENTS_MANIFEST,
  COMMUNITY_MANIFEST,
  parsePagesBaseUrl,
  serializeCommentsManifest,
  serializeCommunityManifest,
} from '@slug/contract'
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

function communityManifest({site, articles}: PublicationModel) {
  // Group after filtering so a draft or a post from another section can't
  // displace the first public version, even in a local draft preview.
  const posts = articles.filter(post => post.section === ARTICLE_ROUTE_SEGMENT && !post.draft)
  const {owner, repo, baseUrl, commentsOrigin, discussionCategory} = site
  const comments = site.comments && commentsOrigin && parsePagesBaseUrl(commentsOrigin).ok
  return serializeCommunityManifest({
    version: 1,
    owner,
    repo,
    baseUrl,
    ...(comments ? {commentsOrigin, category: discussionCategory} : {}),
    articles: archiveGroups(posts).map(({post, versions}) => {
      const {canonicalUrl, title, description, publishedAt} = post
      const topic = post.tags.find(tag => /^[a-z0-9-]{1,30}$/i.test(tag))?.toLowerCase()
      const thread = comments ? versions.find(version => version.comments) : undefined
      const discussionUrl = thread?.sharedDiscussion?.canonicalUrl ?? thread?.canonicalUrl
      return {canonicalUrl, title, description, publishedAt, topic, discussionUrl}
    }),
  })
}

/** Assembly and verification share the same explicit list of optional files. */
export function publicationManifests(model: PublicationModel) {
  return {
    [COMMENTS_MANIFEST]: model.site.comments ? commentsManifest(model) : undefined,
    [COMMUNITY_MANIFEST]: model.site.community ? communityManifest(model) : undefined,
  }
}
