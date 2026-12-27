import Head from 'next/head'
import type {Thread} from './model'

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
  function content(item: {author: {login: string}; createdAt: number; body: string}) {
    return {
      author: {'@type': 'Person', name: item.author.login},
      datePublished: new Date(item.createdAt).toISOString(),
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
    comment: comments.map(reply => ({'@type': 'Comment', ...content(reply)})),
  }
  // Never let a user-supplied closing tag terminate the JSON script.
  return JSON.stringify(data).replaceAll('<', '\\u003c')
}
