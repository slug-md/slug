import {createMemo} from 'solid-js'
import {useHead, type HeadTag} from '@solidjs/web'
import type {Thread, Viewer} from './model'
import {profileUrl, commentUrl, postUrl} from './urls'

interface Props {
  title: string
  description?: string
  canonical?: string
  noindex?: boolean
  thread?: Thread
  article?: {published: number; modified: string; author: Viewer}
}

export function Metadata(props: Props) {
  // useHead evaluates its getter at flush time. Read JSX props under a
  // component-owned memo so their dependencies cannot shift hydration IDs.
  const head = createMemo(() => {
    const {title, description, canonical, noindex, thread, article} = props
    const name = title + ' · Slug Community'
    const tags: HeadTag[] = [
      {tag: 'title', props: {children: name}},
      {tag: 'meta', props: {property: 'og:title', content: name}},
      {tag: 'meta', props: {property: 'og:type', content: thread || article ? 'article' : 'website'}},
    ]
    if (noindex) tags.push({tag: 'meta', props: {name: 'robots', content: 'noindex'}})
    if (canonical)
      tags.push(
        {tag: 'link', props: {rel: 'canonical', href: canonical}},
        {tag: 'meta', props: {property: 'og:url', content: canonical}},
      )
    if (description)
      tags.push(
        {tag: 'meta', props: {name: 'description', content: description}},
        {tag: 'meta', props: {property: 'og:description', content: description}},
      )
    const data = thread
      ? structuredData(thread, canonical)
      : article && {
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: title,
          url: canonical,
          mainEntityOfPage: canonical,
          description,
          datePublished: new Date(article.published).toISOString(),
          dateModified: article.modified,
          author: {
            '@type': 'Person',
            name: article.author.login,
            url: 'https://github.com/' + encodeURIComponent(article.author.login),
          },
        }
    if (data)
      tags.push({
        tag: 'script',
        key: 'structured-data',
        props: {type: 'application/ld+json', children: JSON.stringify(data).replaceAll('<', '\\u003c')},
      })
    return tags
  })
  useHead(head)
  return null
}

function structuredData({post, comments}: Thread, url?: string) {
  const origin = url && new URL(url).origin
  const base = (origin ?? '') + postUrl(post.id, post.title)
  function content(item: {author: Viewer; createdAt: number; editedAt: number | null; body: string}) {
    return {
      author: {'@type': 'Person', name: item.author.login, url: (origin ?? '') + profileUrl(item.author)},
      datePublished: new Date(item.createdAt).toISOString(),
      dateModified: item.editedAt == null ? undefined : new Date(item.editedAt).toISOString(),
      text: item.body,
    }
  }
  return {
    '@context': 'https://schema.org',
    '@type': 'DiscussionForumPosting',
    url,
    headline: post.title,
    ...content(post),
    commentCount: post.commentCount,
    comment: comments.map(reply => ({
      '@type': 'Comment',
      url: commentUrl(base, reply.id),
      parentItem: reply.parent ? {'@type': 'Comment', url: commentUrl(base, reply.parent.id)} : undefined,
      ...content(reply),
    })),
  }
}
