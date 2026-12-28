import Head from 'next/head'
import type {Thread, Viewer} from './model'
import {profileUrl, commentUrl, postUrl} from './urls'

interface Props {
  title: string
  description?: string
  canonical?: string
  noindex?: boolean
  thread?: Thread
}

export function Metadata({title, description, canonical, noindex, thread}: Props) {
  const name = title + ' · Slug Community'
  return (
    <>
      <Head>
        <title>{name}</title>
        <link rel="alternate" type="application/atom+xml" title="Slug Community" href="/feed.xml" />
        {noindex && <meta name="robots" content="noindex" />}
        {canonical && <link rel="canonical" href={canonical} />}
        {description && <meta name="description" content={description} />}
        {description && <meta property="og:description" content={description} />}
        {canonical && <meta property="og:url" content={canonical} />}
        <meta property="og:title" content={name} />
        <meta property="og:type" content={thread ? 'article' : 'website'} />
      </Head>
      {thread && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{__html: structuredData(thread, canonical)}} />
      )}
    </>
  )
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
  const data = {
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
  // Never let a user-supplied closing tag terminate the JSON script.
  return JSON.stringify(data).replaceAll('<', '\\u003c')
}
